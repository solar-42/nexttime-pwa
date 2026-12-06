import type { SharingEnv, SharingDatabase, SharingStatement } from './types';
import { requirePublisher, requirePublisherMutation, type AuthDependencies } from './auth';
import { fail, jsonBody, SharingError } from './errors';
import { readUploadIntent, jsonDigest, sha256, PART_BYTES, uploadFootprint, DERIVATIVE_BUDGET, PROJECTION_BUDGET } from './upload-intent';
type Publisher = Awaited<ReturnType<typeof requirePublisher>>;
interface UploadRow {
    id: string;
    share_id: string;
    revision: number;
    owner_id: string;
    state: string;
    bytes: number;
    expires_at: number;
    intent_sha256: string;
    expected_control_version: number;
    control_version: number;
    current_revision: number | null;
    share_state: string;
}
interface PartRow {
    state: string;
    attempt_id: string;
    lease_until: number | null;
    object_key: string;
    sha256: string;
    bytes: number;
}
export interface UploadStatus {
    uploadId: string;
    shareId: string;
    revision: number;
    controlVersion: number;
    phase: string;
    expiresAt: string;
    partBytes: number;
    confirmedParts: {
        number: number;
        sha256: string;
        bytes: number;
    }[];
    jobId: string | null;
    cleanupPending: boolean;
}
const LEASE_SECONDS = 300;
// All assertion statements run inside the same D1.batch as their writes. A false
// assertion aborts the entire transaction, including quota and outbox effects.
const guard = (db: SharingDatabase, sql: string, ...values: unknown[]) => db.prepare(`INSERT INTO sharing_upload_assertions(valid) VALUES(CASE WHEN (${sql}) THEN 1 ELSE 0 END)`).bind(...values);
const changed = (db: SharingDatabase) => guard(db, 'changes()=1');
async function transaction(db: SharingDatabase, statements: SharingStatement[]) {
    try {
        await db.batch([...statements, db.prepare('DELETE FROM sharing_upload_assertions')]);
    }
    catch (e) {
        if (/quota_exceeded|quota_accounts|quota_ledger/i.test(String(e)))
            fail('quota_exceeded', 409);
        if (/sharing_upload_guard|UNIQUE constraint failed/i.test(String(e)))
            fail('upload_conflict', 409);
        throw e;
    }
}
export class UploadService {
    constructor(private env: SharingEnv, private deps: AuthDependencies = {}) { }
    private now() { return Math.floor((this.deps.now ?? (() => Date.now() / 1000))()); }
    private get db() { if (!this.env.SHARING_DB)
        return fail('configuration_required', 503); return this.env.SHARING_DB; }
    private get bucket() { if (!this.env.SHARING_MEDIA)
        return fail('configuration_required', 503); return this.env.SHARING_MEDIA; }
    private eligibility(p: Publisher) { return guard(this.db, `EXISTS(SELECT 1 FROM publishers p JOIN publisher_identities i ON i.publisher_id=p.id JOIN publisher_invites v ON v.email_lookup=i.email_lookup JOIN publisher_sessions s ON s.publisher_id=p.id WHERE p.id=? AND p.status='active' AND v.state='active' AND (v.expires_at IS NULL OR v.expires_at>?) AND s.token_digest=? AND s.revoked_at IS NULL AND s.expires_at>?)`, p.id, this.now(), p.tokenDigest, this.now()); }
    private active(u: UploadRow) { return guard(this.db, `EXISTS(SELECT 1 FROM share_uploads u JOIN share_revisions r ON r.share_id=u.share_id AND r.revision=u.revision JOIN shares s ON s.id=u.share_id WHERE u.id=? AND u.state='uploading' AND r.state='uploading' AND u.expires_at>? AND s.control_version=r.expected_control_version AND s.current_revision IS r.base_revision AND s.state IN ('draft','published','withdrawn'))`, u.id, this.now()); }
    private async row(id: string, owner: string) {
        const u = await this.db.prepare(`SELECT u.*,r.expected_control_version,s.control_version,s.current_revision,s.state AS share_state FROM share_uploads u JOIN share_revisions r ON r.share_id=u.share_id AND r.revision=u.revision JOIN shares s ON s.id=u.share_id WHERE u.id=? AND u.owner_id=?`).bind(id, owner).first<UploadRow>();
        if (!u)
            return fail('not_found', 404);
        return u;
    }
    private check(u: UploadRow) { if (u.expires_at <= this.now())
        fail('upload_expired', 410); if (u.state !== 'uploading' || u.control_version !== u.expected_control_version || !['draft', 'published', 'withdrawn'].includes(u.share_state))
        fail('upload_conflict', 409); }
    async create(request: Request): Promise<UploadStatus> {
        const p = await requirePublisherMutation(request, this.env, this.deps);
        const intent = await readUploadIntent(request, p.id);
        const hash = await jsonDigest(intent), db = this.db;
        const previous = await db.prepare('SELECT id,intent_sha256 FROM share_uploads WHERE owner_id=? AND idempotency_key=?').bind(p.id, intent.idempotencyKey).first<{
            id: string;
            intent_sha256: string;
        }>();
        if (previous) {
            if (previous.intent_sha256 !== hash)
                fail('idempotency_conflict', 409);
            return this.describe(await this.row(previous.id, p.id));
        }
        const siteLimit = Number(this.env.SHARING_SITE_BYTES);
        if (!Number.isSafeInteger(siteLimit) || siteLimit < 1)
            fail('configuration_required', 503);
        const invite = await db.prepare('SELECT v.limit_bytes,v.max_shares FROM publisher_identities i JOIN publisher_invites v ON v.email_lookup=i.email_lookup WHERE i.publisher_id=?').bind(p.id).first<{
            limit_bytes: number;
            max_shares: number;
        }>();
        if (!invite)
            return fail('publishing_not_allowed', 403);
        const shareId = intent.shareId ?? crypto.randomUUID(), uploadId = crypto.randomUUID(), now = this.now(), control = intent.expectedControlVersion + 1;
        const count = await db.prepare("SELECT count(*) AS n FROM shares WHERE owner_id=? AND state!='deleted'").bind(p.id).first<{
            n: number;
        }>();
        if (!intent.shareId && (count?.n ?? 0) >= invite.max_shares)
            fail('share_limit', 409);
        const last = await db.prepare('SELECT coalesce(max(revision),0) AS n FROM share_revisions WHERE share_id=?').bind(shareId).first<{
            n: number;
        }>();
        const revision = (last?.n ?? 0) + 1;
        const statements = [this.eligibility(p), db.prepare('INSERT INTO quota_accounts(id,limit_bytes) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET limit_bytes=excluded.limit_bytes').bind('site', siteLimit),
            db.prepare('INSERT INTO quota_accounts(id,limit_bytes) SELECT ?,v.limit_bytes FROM publisher_identities i JOIN publisher_invites v ON v.email_lookup=i.email_lookup WHERE i.publisher_id=? ON CONFLICT(id) DO UPDATE SET limit_bytes=excluded.limit_bytes').bind(`publisher:${p.id}`, p.id), changed(db)];
        if (!intent.shareId) {
            statements.push(guard(db, `(SELECT count(*) FROM shares WHERE owner_id=? AND state!='deleted')<(SELECT v.max_shares FROM publisher_identities i JOIN publisher_invites v ON v.email_lookup=i.email_lookup WHERE i.publisher_id=?)`, p.id, p.id), db.prepare('INSERT INTO shares(id,owner_id,updated_at) VALUES(?,?,?)').bind(shareId, p.id, now));
        }
        statements.push(db.prepare(`UPDATE shares SET control_version=control_version+1,updated_at=? WHERE id=? AND owner_id=? AND control_version=? AND current_revision IS ? AND state IN ('draft','published','withdrawn') AND NOT EXISTS(SELECT 1 FROM share_revisions WHERE share_id=? AND state IN ('uploading','checking','pending_review'))`).bind(now, shareId, p.id, intent.expectedControlVersion, intent.baseRevision, shareId), changed(db), db.prepare('INSERT INTO quota_ledger(id,owner_id,idempotency_key,reserved_bytes,created_at) VALUES(?,?,?,?,?)').bind(uploadId, p.id, intent.idempotencyKey, uploadFootprint(intent.bytes), now), db.prepare("INSERT INTO share_revisions(share_id,revision,base_revision,expected_control_version,state,package_sha256,content_sha256,consent_sha256,policy_version,view_json,created_at) VALUES(?,?,?,?,'uploading',?,?,?,?,?,?)").bind(shareId, revision, intent.baseRevision, control, intent.packageSha256, intent.contentSha256, intent.consentSha256, intent.policyVersion, JSON.stringify(intent.view), now), db.prepare("INSERT INTO share_uploads(id,share_id,revision,owner_id,idempotency_key,intent_sha256,package_sha256,bytes,state,reserved_bytes,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,'uploading',?,?,?)").bind(uploadId, shareId, revision, p.id, intent.idempotencyKey, hash, intent.packageSha256, intent.bytes, uploadFootprint(intent.bytes), now, now + 86400));
        try {
            await transaction(db, statements);
        }
        catch (error) {
            const retry = await db.prepare('SELECT id,intent_sha256 FROM share_uploads WHERE owner_id=? AND idempotency_key=?').bind(p.id, intent.idempotencyKey).first<{
                id: string;
                intent_sha256: string;
            }>();
            if (retry) {
                if (retry.intent_sha256 !== hash)
                    fail('idempotency_conflict', 409);
                return this.describe(await this.row(retry.id, p.id));
            }
            throw error;
        }
        return this.describe(await this.row(uploadId, p.id));
    }
    private async describe(u: UploadRow): Promise<UploadStatus> {
        const parts = await this.db.prepare("SELECT part_number AS number,sha256,bytes FROM upload_parts WHERE upload_id=? AND state='confirmed' ORDER BY part_number").bind(u.id).all<{
            number: number;
            sha256: string;
            bytes: number;
        }>();
        const job = await this.db.prepare('SELECT id FROM processing_jobs WHERE upload_id=?').bind(u.id).first<{
            id: string;
        }>();
        const pending = await this.db.prepare("SELECT 1 AS pending FROM storage_objects WHERE reservation_id=? AND state IN ('allocated','deleting') LIMIT 1").bind(u.id).first();
        return { uploadId: u.id, shareId: u.share_id, revision: u.revision, controlVersion: u.expected_control_version, phase: u.state === 'uploading' && u.expires_at <= this.now() ? 'expired' : u.state, expiresAt: new Date(u.expires_at * 1000).toISOString(), partBytes: PART_BYTES, confirmedParts: parts.results, jobId: job?.id ?? null, cleanupPending: !!pending };
    }
    async status(request: Request, id: string) { const p = await requirePublisher(request, this.env, { ...this.deps, capability: 'manage' }); return this.describe(await this.row(id, p.id)); }
    async put(request: Request, id: string, number: number): Promise<UploadStatus> {
        const p = await requirePublisherMutation(request, this.env, this.deps), u = await this.row(id, p.id);
        this.check(u);
        if (!Number.isInteger(number) || number < 0 || number >= Math.ceil(u.bytes / PART_BYTES))
            fail('invalid_part', 400);
        const size = Math.min(PART_BYTES, u.bytes - number * PART_BYTES), supplied = request.headers.get('X-Content-SHA256');
        if (!supplied || !/^[a-f0-9]{64}$/.test(supplied))
            fail('invalid_digest', 400);
        // Allocate only the expected part, never Content-Length or the whole package.
        const data = new Uint8Array(size), reader = request.body?.getReader();
        if (!reader)
            return fail('invalid_part_size', 400);
        let offset = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                if (offset + value.byteLength > size)
                    fail('invalid_part_size', 413);
                data.set(value, offset);
                offset += value.byteLength;
            }
        }
        finally {
            await reader.cancel();
        }
        if (offset !== size)
            fail('invalid_part_size', 400);
        const hash = await sha256(data);
        if (hash !== supplied)
            fail('digest_mismatch', 400);
        const part = await this.db.prepare('SELECT * FROM upload_parts WHERE upload_id=? AND part_number=?').bind(id, number).first<PartRow>();
        if (part?.state === 'confirmed') {
            if (part.sha256 !== hash || part.bytes !== size)
                fail('part_conflict', 409);
            await transaction(this.db, [this.eligibility(p), this.active(u)]);
            return this.describe(await this.row(id, p.id));
        }
        if (part?.state === 'writing' && (part.lease_until ?? 0) > this.now())
            fail('part_busy', 409);
        const attempts = await this.db.prepare('SELECT count(*) AS n FROM upload_object_writes WHERE upload_id=? AND part_number=?').bind(id, number).first<{
            n: number;
        }>();
        if ((attempts?.n ?? 0) >= 3)
            fail('part_attempts_exhausted', 409);
        const now = this.now(), attempt = crypto.randomUUID(), key = `shares/${u.share_id}/${u.revision}/uploads/${id}/attempts/${attempt}/${number}`, db = this.db;
        const statements = [this.eligibility(p), this.active(u), guard(db, '(SELECT count(*) FROM upload_object_writes WHERE upload_id=? AND part_number=?)<3', id, number), guard(db, "EXISTS(SELECT 1 FROM quota_ledger WHERE id=? AND state='active' AND reserved_bytes>=?)", id, size + 2 * u.bytes + DERIVATIVE_BUDGET + PROJECTION_BUDGET),
            db.prepare(`INSERT INTO upload_parts(upload_id,part_number,state,attempt_id,lease_until,object_key,sha256,bytes,updated_at) VALUES(?,?,'writing',?,?,?,?,?,?) ON CONFLICT(upload_id,part_number) DO UPDATE SET state='writing',attempt_id=excluded.attempt_id,lease_until=excluded.lease_until,object_key=excluded.object_key,sha256=excluded.sha256,bytes=excluded.bytes,updated_at=excluded.updated_at WHERE upload_parts.state='deleting' OR (upload_parts.state='writing' AND upload_parts.lease_until<=?)`).bind(id, number, attempt, now + LEASE_SECONDS, key, hash, size, now, now), changed(db),
            db.prepare("INSERT INTO storage_objects(object_key,reservation_id,share_id,revision,attempt_id,role,state,bytes,sha256,lease_until,created_at) VALUES(?,?,?,?,?,'part','allocated',?,?,?,?)").bind(key, id, u.share_id, u.revision, attempt, size, hash, now + LEASE_SECONDS, now),
            db.prepare('INSERT INTO upload_object_writes(object_key,upload_id,part_number) VALUES(?,?,?)').bind(key, id, number)];
        if (part)
            statements.push(db.prepare("UPDATE storage_objects SET state='deleting',delete_after=? WHERE object_key=? AND state!='deleted'").bind(now, part.object_key));
        try {
            await transaction(db, statements);
        }
        catch (e) {
            if (e instanceof SharingError && e.code === 'upload_conflict') {
                const concurrent = await db.prepare('SELECT * FROM upload_parts WHERE upload_id=? AND part_number=?').bind(id, number).first<PartRow>();
                if (concurrent?.state === 'confirmed' && concurrent.sha256 === hash && concurrent.bytes === size) {
                    await transaction(db, [this.eligibility(p), this.active(u)]);
                    return this.describe(await this.row(id, p.id));
                }
                if (concurrent?.state === 'confirmed')
                    fail('part_conflict', 409);
                if (concurrent?.state === 'writing' && (concurrent.lease_until ?? 0) > this.now())
                    fail('part_busy', 409);
            }
            throw e;
        }
        try {
            await this.bucket.put(key, data.buffer, { sha256: hash, httpMetadata: { contentType: 'application/octet-stream' } });
        }
        catch {
            // A failed response is not proof of absence. Keep this attempt charged and
            // unsettled for reconciliation; no speculative deletion/release.
            await this.retire(key);
            fail('part_write_uncertain', 503);
        }
        await db.prepare('UPDATE upload_object_writes SET settled_at=? WHERE object_key=?').bind(this.now(), key).run();
        try {
            await transaction(db, [this.eligibility(p), this.active(u), db.prepare("UPDATE upload_parts SET state='confirmed',updated_at=? WHERE upload_id=? AND part_number=? AND state='writing' AND attempt_id=? AND lease_until>? AND object_key=?").bind(this.now(), id, number, attempt, this.now(), key), changed(db), db.prepare("UPDATE storage_objects SET state='present' WHERE object_key=? AND state='allocated'").bind(key), changed(db)]);
        }
        catch (error) {
            await this.retire(key);
            await this.cleanup(id);
            throw error;
        }
        // Reap only acknowledged, retired attempts; live or unknown writers stay charged.
        await this.cleanup(id);
        return this.describe(await this.row(id, p.id));
    }
    private async retire(key: string) { await this.db.batch([this.db.prepare("UPDATE storage_objects SET state='deleting',delete_after=? WHERE object_key=? AND state!='deleted'").bind(this.now(), key), this.db.prepare("UPDATE upload_parts SET state='deleting',lease_until=NULL WHERE object_key=? AND state='writing'").bind(key)]); }
    async complete(request: Request, id: string) {
        const p = await requirePublisherMutation(request, this.env, this.deps);
        await jsonBody(request, []);
        const u = await this.row(id, p.id), db = this.db;
        if (u.state === 'checking') {
            if (u.control_version !== u.expected_control_version)
                fail('upload_conflict', 409);
            return this.describe(u);
        }
        this.check(u);
        const count = Math.ceil(u.bytes / PART_BYTES);
        const valid = await db.prepare(`SELECT count(*) AS n FROM upload_parts WHERE upload_id=? AND state='confirmed' AND part_number>=0 AND part_number<? AND bytes=min(?,?-part_number*?)`).bind(id, count, PART_BYTES, u.bytes, PART_BYTES).first<{
            n: number;
        }>();
        if (valid?.n !== count)
            fail('parts_incomplete', 409);
        const job = crypto.randomUUID(), now = this.now();
        try {
            await transaction(db, [this.eligibility(p), this.active(u), guard(db, `(SELECT count(*) FROM upload_parts WHERE upload_id=?)=? AND (SELECT count(*) FROM upload_parts p JOIN storage_objects o ON o.object_key=p.object_key WHERE p.upload_id=? AND p.state='confirmed' AND o.state='present' AND p.part_number>=0 AND p.part_number<? AND p.bytes=min(?,?-p.part_number*?))=?`, id, count, id, count, PART_BYTES, u.bytes, PART_BYTES, count),
                db.prepare("UPDATE share_uploads SET state='checking' WHERE id=? AND state='uploading'").bind(id), changed(db), db.prepare("UPDATE share_revisions SET state='checking' WHERE share_id=? AND revision=? AND state='uploading'").bind(u.share_id, u.revision), changed(db),
                db.prepare("INSERT INTO processing_jobs(id,upload_id,state,next_attempt_at,expected_control_version,created_at,updated_at) VALUES(?,?,'queued',?,?,?,?)").bind(job, id, now, u.expected_control_version, now, now), db.prepare('INSERT INTO job_outbox(id,job_id,dedupe_key,next_attempt_at,created_at) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), job, `process:${id}`, now, now)]);
        }
        catch (error) {
            const retry = await this.row(id, p.id);
            if (retry.state === 'checking' && retry.control_version === retry.expected_control_version)
                return this.describe(retry);
            throw error;
        }
        return this.describe(await this.row(id, p.id));
    }
    async cancel(request: Request, id: string) {
        const p = await requirePublisherMutation(request, this.env, { ...this.deps, capability: 'manage' });
        await jsonBody(request, []);
        const u = await this.row(id, p.id), db = this.db, now = this.now();
        if (!['cancelled', 'expired'].includes(u.state)) {
            if (!['uploading', 'checking', 'failed'].includes(u.state))
                fail('upload_conflict', 409);
            try {
                await transaction(db, [db.prepare("UPDATE share_uploads SET state=?,cancelled_at=? WHERE id=? AND owner_id=? AND state IN ('uploading','checking','failed')").bind(u.expires_at <= now ? 'expired' : 'cancelled', now, id, p.id), changed(db),
                    db.prepare('UPDATE shares SET control_version=control_version+1,updated_at=? WHERE id=? AND control_version=?').bind(now, u.share_id, u.expected_control_version),
                    db.prepare("UPDATE share_revisions SET state='cancelled',delete_after=? WHERE share_id=? AND revision=? AND state IN ('uploading','checking','failed')").bind(now, u.share_id, u.revision), changed(db),
                    db.prepare("UPDATE processing_jobs SET state='cancelled',fencing_token=fencing_token+1,lease_until=NULL,updated_at=? WHERE upload_id=? AND state IN ('queued','running','failed')").bind(now, id),
                    db.prepare("UPDATE upload_parts SET state='deleting',lease_until=NULL WHERE upload_id=?").bind(id), db.prepare("UPDATE storage_objects SET state='deleting',delete_after=? WHERE reservation_id=? AND state!='deleted'").bind(now, id),
                    db.prepare("UPDATE quota_ledger SET reserved_bytes=0 WHERE id=? AND state='active'").bind(id)]);
            }
            catch (error) {
                if (!(error instanceof SharingError) || error.code !== 'upload_conflict' || !['cancelled', 'expired'].includes((await this.row(id, p.id)).state))
                    throw error;
            }
        }
        await this.cleanup(id);
        return this.describe(await this.row(id, p.id));
    }
    private async cleanup(id: string) {
        // Unsettled writes intentionally have no time-based automatic release. A hard
        // lifetime/absence proof belongs to the reconciler, not an HTTP lease timeout.
        const candidates = await this.db.prepare("SELECT o.object_key FROM storage_objects o JOIN upload_object_writes w ON w.object_key=o.object_key WHERE o.reservation_id=? AND o.state='deleting' AND w.settled_at IS NOT NULL LIMIT 32").bind(id).all<{
            object_key: string;
        }>();
        for (const { object_key: key } of candidates.results) {
            try {
                await this.bucket.delete(key);
                await this.db.prepare("UPDATE storage_objects SET state='deleted' WHERE object_key=? AND state='deleting'").bind(key).run();
            }
            catch { /* Keep charged; a repeated cancel/cleanup retries this exact key. */ }
        }
        await this.db.batch([this.db.prepare("UPDATE quota_ledger SET state='released' WHERE id=? AND reserved_bytes=0 AND charged_bytes=0 AND EXISTS(SELECT 1 FROM share_uploads WHERE id=? AND state IN ('cancelled','expired'))").bind(id, id),
            this.db.prepare("UPDATE shares SET state='deleted',updated_at=? WHERE id=(SELECT share_id FROM share_uploads WHERE id=?) AND current_revision IS NULL AND state='draft' AND NOT EXISTS(SELECT 1 FROM share_revisions WHERE share_id=shares.id AND state NOT IN ('cancelled','deleted')) AND NOT EXISTS(SELECT 1 FROM storage_objects WHERE share_id=shares.id AND state!='deleted')").bind(this.now(), id)]);
    }
}
