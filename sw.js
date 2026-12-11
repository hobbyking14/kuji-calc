/* =========================================================
   이치방쿠지 손익 계산기 — sw.js
   홈 화면에 추가(설치) 지원을 위한 최소 서비스 워커.

   원칙
   - 캐시를 저장하지 않는 network-first(사실상 pass-through).
     GitHub Pages에 새 파일을 올리면 설치된 앱도 곧바로 최신 화면을 받습니다.
   - 같은 출처(계산기 파일)만 다룹니다. 쿠팡 배너·폰트 등 외부 요청은 그대로 통과.
   - API 키·개인정보·쿠키를 읽거나 저장하지 않습니다.
   ========================================================= */
'use strict';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  /* 네트워크 우선 · 실패하면 캐시 없이 그대로 오류를 돌려줍니다(오래된 파일 방지). */
  event.respondWith(fetch(req));
});
