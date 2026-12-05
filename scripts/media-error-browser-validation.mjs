import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    // Simulate a worker conversion failure followed by a storage read failure.
    const getDirectory = navigator.storage.getDirectory.bind(navigator.storage);
    let failRead = false;
    navigator.storage.getDirectory = () => failRead
      ? Promise.reject(new DOMException('Storage unavailable', 'NotReadableError'))
      : getDirectory();
    window.Worker = class {
      postMessage() {
        failRead = true;
        queueMicrotask(() => this.onmessage({ data: {
          type: 'error', message: '模拟视频解码失败', stage: '检查编解码支持',
          source: '3840×2160 · 视频 hevc · 音频 aac',
        } }));
      }
      terminate() {}
    };
  });
  await page.goto(new URL('/validation.html', process.env.PWA_TEST_ORIGIN ?? 'http://127.0.0.1:4181').href);
  const media = page.locator('section[aria-labelledby="media-title"]');
  await media.getByLabel('本地视频').setInputFiles({ name: 'test.mov', mimeType: 'video/quicktime', buffer: Buffer.from('test') });
  await media.getByRole('button', { name: '开始本机压缩' }).click();
  await page.waitForFunction(() => !document.querySelector('#media-file').disabled);
  const feedback = await media.innerText();
  assert.match(feedback, /模拟视频解码失败/);
  assert.match(feedback, /检查编解码支持/);
  assert.match(feedback, /3840×2160 · 视频 hevc · 音频 aac/);
  console.log('Media failure feedback survives a failed storage read.');

  const fixture = process.env.PWA_MEDIA_MULTITRACK_FIXTURE;
  if (fixture) {
    const actual = await browser.newPage();
    await actual.goto(process.env.PWA_TEST_ORIGIN ?? 'http://127.0.0.1:4181');
    const panel = actual.locator('section[aria-labelledby="media-title"]');
    await panel.getByLabel('本地视频').setInputFiles(fixture);
    await panel.getByRole('button', { name: '开始本机压缩' }).click();
    const alert = panel.getByRole('alert');
    await alert.waitFor();
    const text = await alert.innerText();
    assert.match(text, /选择回看副本的音轨/);
    assert.match(text, /2 条可解码音轨/);
    assert.match(text, /3840×2160 avc · 音频 aac、aac/);
    assert.equal(await panel.getByRole('button', { name: '播放本机副本' }).count(), 0);
    console.log('The worker reports ambiguous selection when both audio tracks can be decoded.');
  }
  const compatibilityFixtures = process.env.PWA_MEDIA_UNKNOWN_AUDIO_FIXTURES?.split(',') ?? [];
  for (const [index, fixture] of compatibilityFixtures.entries()) {
    const actual = await browser.newPage();
    try {
      await actual.goto(process.env.PWA_TEST_ORIGIN ?? 'http://127.0.0.1:4181');
      const panel = actual.locator('section[aria-labelledby="media-title"]');
      await panel.getByLabel('输出规格').selectOption(index % 2 === 0 ? '720' : '1080');
      await panel.getByLabel('本地视频').setInputFiles(fixture);
      await panel.getByRole('button', { name: '开始本机压缩' }).click();
      await actual.waitForFunction(() => !document.querySelector('#media-file').disabled, null, { timeout: 45000 });
      assert.equal(await panel.getByRole('alert').count(), 0, await panel.innerText());
      await panel.getByRole('button', { name: '播放本机副本' }).waitFor();
      await actual.reload();
      await panel.getByText('回看副本保留 1 条 AAC 音轨，另 1 条不兼容的音轨未纳入副本。').waitFor();
      await panel.getByRole('button', { name: '播放本机副本' }).click();
      const video = panel.locator('video');
      const bytes = await video.evaluate(async element => Array.from(new Uint8Array(await (await fetch(element.src)).arrayBuffer())));
      const output = new Input({source: new BlobSource(new Blob([Uint8Array.from(bytes)])), formats: ALL_FORMATS});
      try {
        const audio = await output.getAudioTracks();
        assert.equal(audio.length, 1);
        assert.equal(await audio[0].getCodec(), 'aac');
        assert.ok(await audio[0].computeDuration() > 0.9);
        const videos = await output.getVideoTracks();
        assert.equal(videos.length, 1);
        assert.equal(await videos[0].getDisplayHeight(), index % 2 === 0 ? 720 : 1080);
      } finally {
        output.dispose();
      }
      console.log(`The ${index % 2 === 0 ? 720 : 1080}p copy keeps the AAC track and reports the unknown track after reload.`);
    } finally {
      await actual.close();
    }
  }
} finally {
  await browser.close();
}
