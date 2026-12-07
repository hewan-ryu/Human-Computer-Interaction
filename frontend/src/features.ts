/**
 * 기능 스위치 (DESIGN.md 7-2). 1단계 API 정리 결과대로 켜고 끈다.
 * 꺼진 기능은 화면에 보이되 누를 수 없고 "준비 중이에요"가 뜬다 (components/Feature.tsx).
 * 켜려면 BACKEND_TODO.md의 API가 먼저 있어야 한다.
 */
export const FEATURES = {
  // 계정
  login: true,              // 이메일·비밀번호 로그인, 회원가입 (백엔드는 이메일만 받음)
  guestMode: true,          // 로그인 없이 체험하기: 누를 때마다 새 일회용 계정
  guestMigrate: false,      //   └ 게스트 글을 가입한 계정으로 옮기기 (API 없음)
  sampleTour: false,        // 내 글 - 예시 글 읽기 전용으로 보기

  // 글쓰기 - 대화
  chatQuestionLoop: true,   // Bloex 질문 받기 (Step1–5)
  applyAnswerToPost: true,  // 답을 글에 반영 (POST draft)
  questionHints: false,     // 질문 아래 힌트 단어 (백엔드가 힌트를 주지 않음)
  questionReason: true,     // [질문 이유]
  skipQuestion: true,       // [건너뛰기]
  pauseQuestions: true,     // [질문 다시 받기] (질문이 끝난 뒤에만. [질문 멈추기] 버튼은 뺐음)
  pauseRequests: false,     //   └ 멈춘 동안 부탁하기 (짧게, 담백하게...) (API 없음)
  postType: false,          // 글 종류 선택
  extraTopics: false,       // + 다른 이야기도 담기: 화면에서 뺐음 (스위치만 남김)
  progressStream: true,     // 진행 표시: SSE 대신 실제 두 요청(질문 → 글 반영) 순서로 2단계
  paragraphEdit: false,     // 문단 선택 후 더 짧게 / 담백하게 / 다시 쓰기
  paragraphLock: true,      // 직접 고친 문단은 PUT article의 locked로 저장 (화면에 잠금 표시는 없음)
  undo: true,               // [되돌리기] (이전 문단을 프런트에 보관 → PUT article)
  titleSuggest: false,      // 제목 추천
  materialMeter: true,      // 글 재료 (글 길이로 계산)
  myStory: false,           // 나만의 이야기 (문장별 판정이 응답에 없음)
  autosave: true,           // 자동 저장 (서버가 매번 저장)
  voiceInput: true,         // 마이크로 말해서 답하기 (브라우저 음성 인식, 지원하는 브라우저에서만 버튼이 보임)

  // 사진
  photoUpload: true,        // 사진 올리기 · 글 속 사진 블록 (옮기기, 빼기) · 사진 칸
  photoOrganize: false,
  photoPanel: false,

  // 완성
  doneSummary: false,       // 완성 화면 오른쪽 요약 (대표 사진, 나만의 이야기 목록)
  coverSuggest: true,       //   └ 대표 사진 추천 (POST/PUT cover)
  doneMissingTopics: true,  //   └ "비슷한 글에 많던 OO은 없어요" (metrics.missing)
  copyForNaver: true,       // 네이버 블로그용으로 복사

  // 메모 · 내 글 · 기타
  memoSave: true,
  memoClassify: false,      // 메모 키워드 뽑기 · 글감 지도
  memoToPost: true,         // 이 메모로 글쓰기 (첫 답으로 보냄)
  postsList: true,
  profileTone: true,        // 프로필 - 내 말투 분석 보기, 다시 분석
  toneEdit: true,           //   └ 말투 직접 고치기
  blogChange: true,         //   └ 블로그 바꾸기 (말투 다시 분석)
  insight: true,            // 홈 분석 대시보드 (분석 팀 데이터: scripts/build_insight_data.py → pages/home/insightData.json)
  dailyLimit: false,        // 하루 AI 호출 50번 제한 (lib/usage.ts). 켜면 브라우저마다 센다
} as const;

export type FeatureName = keyof typeof FEATURES;

export const isOn = (name: FeatureName): boolean => FEATURES[name];
