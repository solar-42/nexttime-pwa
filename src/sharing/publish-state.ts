import type {PublicationSelection,PreparedPublication} from '../../shared/sharing/contracts';
import type {PublicationSource} from './source';
import {hash,jcs} from '../memories/archive/vendor/validator.js';
import {buildConsentHash} from './projection';
import {consentBody} from './prepare';
export interface PublishDraft {id:string;sourceSha256:string;namespace:string;selection:PublicationSelection;selectionHash:string;preparedSelectionHash:string|null;prepared:PreparedPublication|null;confirmedHash:string|null;publisherId:string|null;updatedAt:string}
export const selectionHash=(selection:PublicationSelection)=>hash(jcs(selection));
export function newDraft(source:PublicationSource,selection:PublicationSelection):PublishDraft{return {id:crypto.randomUUID(),sourceSha256:source.sourceSha256,namespace:crypto.randomUUID(),selection,selectionHash:selectionHash(selection),preparedSelectionHash:null,prepared:null,confirmedHash:null,publisherId:null,updatedAt:new Date().toISOString()};}
export function invalidateConsent(draft:PublishDraft):PublishDraft{return {...draft,selectionHash:selectionHash(draft.selection),prepared:null,preparedSelectionHash:null,confirmedHash:null,publisherId:null,updatedAt:new Date().toISOString()};}
function ready(draft:PublishDraft){return !!draft.prepared&&draft.preparedSelectionHash===selectionHash(draft.selection)&&draft.prepared.consentSha256===buildConsentHash(consentBody(draft.prepared));}
export function confirmDraft(draft:PublishDraft):PublishDraft{if(!ready(draft))throw Error('请先重新准备并阅读完整预览。');return {...draft,confirmedHash:draft.prepared!.consentSha256,publisherId:draft.selection.publisher.publisherId};}
export function canExport(draft:PublishDraft){return ready(draft)&&draft.confirmedHash===draft.prepared!.consentSha256&&draft.publisherId===draft.selection.publisher.publisherId;}
