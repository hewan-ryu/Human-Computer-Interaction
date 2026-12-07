// 실제 배포 시 manifest의 externally_connectable.matches와 함께 추가합니다.
export const ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5190',
  'http://127.0.0.1:5190',
  'https://bloex.ai.hy.miwork.ai'
];