import { test, expect } from '@playwright/test';
import { detectPlatform, isPlatformUrl, isPublicIPv4, downloadDirectMp4 } from '../src/bot/download.mjs';

test('detecta Instagram, TikTok e YouTube/Shorts', () => {
  expect(detectPlatform('https://www.instagram.com/reel/Cx123/')?.id).toBe('instagram');
  expect(detectPlatform('https://www.tiktok.com/@user/video/123')?.id).toBe('tiktok');
  expect(detectPlatform('https://youtube.com/shorts/abc')?.id).toBe('youtube');
  expect(detectPlatform('https://youtu.be/abc')?.id).toBe('youtube');
  expect(detectPlatform('https://vm.tiktok.com/xyz/')?.id).toBe('tiktok');
  expect(isPlatformUrl('https://www.instagram.com/reel/x/')).toBe(true);
  expect(isPlatformUrl('https://example.com/video.mp4')).toBe(false);
});

test('bloqueia endereços de servidor privados ou reservados', () => {
  for (const address of ['0.0.0.0', '10.1.2.3', '127.0.0.1', '169.254.169.254', '192.168.0.1', '::1']) {
    expect(isPublicIPv4(address), address).toBe(false);
  }
  expect(isPublicIPv4('8.8.8.8')).toBe(true);
});

test('recusa URLs inseguras para download direto .mp4', async () => {
  await expect(downloadDirectMp4('http://example.com/video.mp4')).rejects.toThrow('HTTPS');
  await expect(downloadDirectMp4('https://localhost/video.mp4')).rejects.toThrow('HTTPS públicos');
  await expect(downloadDirectMp4('https://example.com/watch?id=123')).rejects.toThrow('.mp4');
});
