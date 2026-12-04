/**
 * 4. 계절 트렌드: 계절마다 블로그 제목에 두드러지게 많이 나온 음식 키워드(트렌드 키워드)와,
 * 그 글 본문에 함께 자주 나온 단어(연계 단어)를 연관어 네트워크로 보여 준다.
 * 명세(데이터 형식 · 출처 · 크기 공식): design/DESIGN.md 5-2 "계절 트렌드".
 * 데이터: seasonTrendData.json (글 수 집계만. 블로거 ID · 글 제목 없음).
 *
 * - 한 화면에 키워드 최대 3개, 키워드마다 연계 단어 최대 3개
 * - 키워드 크기: 면적 ∝ 글 수 (그 계절 최대값 기준), 연계 단어는 항상 키워드보다 작게
 * - 노드 모양(타원 비율·기울기·끊긴 선 위치)은 단어로 만든 시드 난수 → 같은 단어는 늘 같은 모양
 * - 새로고침: 계절마다 섞은 대기열에서 3개씩 꺼내, 한 바퀴 돌기 전에는 같은 키워드가 다시 나오지 않는다
 */
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import raw from './seasonTrendData.json';
import styles from './SeasonTrend.module.css';
import box from './Insight.module.css';
import { HowToRead } from './HowToRead';
import { t } from '../../i18n';

type Link = { word: string; posts: number };
type Keyword = { keyword: string; posts: number; links: Link[] };
const DATA = raw as Record<string, Keyword[]>;

const SEASONS = ['봄', '여름', '가을', '겨울'];
const MAX_KW = 3;
const MAX_LINK = 3;
// 그림판: 넓은 화면은 박스 가로 전체(1200×520), 좁은 화면(760px 이하)은 예전처럼 600×500 (작게 줄어들지 않게)
const CANVAS = { wide: { w: 1200, h: 520 }, narrow: { w: 600, h: 500 } };
const isNarrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
const PAD = 14;
/** 그라데이션 단계: 가운데 색 → 가장자리 흰색 (흰색 섞는 비율 = offset^1.6) */
const STOPS = [0, 0.2, 0.4, 0.6, 0.75, 0.88, 1];
const LINK_FS = 19; // 연계 단어 글씨 (자리가 모자라면 15까지 줄인다)
const LINK_GAP = 40; // 키워드 테두리와 연계 단어 테두리 사이 (연결선 길이)
const NODE_PAD = 9; // 노드끼리 밀어낼 때 더 두는 여유

type Node = {
  kind: 'kw' | 'link';
  word: string;
  posts: number;
  x: number;
  y: number;
  rx: number;
  ry: number;
  rot: number;
  fs: number;
  fixed: boolean;
  parent?: Node;
  dash: { array: string; offset: number };
};
type Layout = { nodes: Node[]; edges: [Node, Node][] };

const shuffle = <T,>(a: T[]): T[] => {
  const xs = a.slice();
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
};

/** 단어마다 늘 같은 난수열 (모양 · 끊긴 선 위치) */
function seeded(str: string): () => number {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
}
const textWidth = (s: string, size: number) => [...s].reduce((w, c) => w + (/[\uAC00-\uD7A3]/.test(c) ? size : size * 0.62), 0);

/** 동그라미 (글로우 노드). 크기만 단어마다 조금씩 다르게. dash는 예전 끊긴 선 모양 (지금은 CSS로 끊김 없이 그린다) */
function shape(word: string, base: number) {
  const rnd = seeded(word);
  const rx = base * (1 + rnd() * 0.08);
  const ry = rx;
  const rot = 0;
  const g1 = 4 + rnd() * 4;
  const g2 = 3 + rnd() * 4;
  const seg1 = 30 + rnd() * 25;
  const dash = { array: `${seg1} ${g1} ${100 - seg1 - g1 - g2} ${g2}`, offset: Math.round(rnd() * 100) };
  return { rx, ry, rot, dash };
}

function anchors(n: number, narrow: boolean): [number, number][] {
  if (narrow) {
    if (n === 1) return [[300, 245]];
    if (n === 2) return [[195, 210], [405, 290]];
    return shuffle<[number, number]>([[160, 150], [440, 165], [295, 365]]);
  }
  // 키워드는 왼쪽 · 가운데 · 오른쪽으로 넓게 (위아래도 엇갈리게)
  if (n === 1) return [[600, 260]];
  if (n === 2) return [[360, 220], [840, 300]];
  return shuffle<[number, number]>([[230, 190], [600, 340], [970, 180]]);
}

/** 타원 가장자리까지의 거리 (방향 a) */
const edgeDist = (n: { rx: number; ry: number }, a: number) => (n.rx * n.ry) / Math.hypot(n.ry * Math.cos(a), n.rx * Math.sin(a));

function layout(season: string, kws: Keyword[], narrow: boolean): Layout {
  const { w: W, h: H } = narrow ? CANVAS.narrow : CANVAS.wide;
  const nodes: Node[] = [];
  const edges: [Node, Node][] = [];
  const pos = anchors(kws.length, narrow);
  const seasonMax = Math.max(...DATA[season].map((x) => x.posts));
  kws.forEach((k, i) => {
    // 면적 ∝ 글 수 (반지름 ∝ √글수). 그 계절의 가장 큰 키워드를 기준으로
    const base = Math.max(37, 98 * Math.sqrt(k.posts / seasonMax));
    const fs = Math.max(24, Math.min(40, base * 0.4));
    const s = shape(k.keyword, base);
    const kn: Node = { kind: 'kw', word: k.keyword, posts: k.posts, x: pos[i][0], y: pos[i][1], fixed: true, fs, ...s };
    kn.rx = kn.ry = Math.max(kn.rx, textWidth(k.keyword, fs) / 2 + 16);
    nodes.push(kn);
    const chosen = shuffle(k.links).slice(0, MAX_LINK);
    const mx = Math.max(...k.links.map((l) => l.posts));
    const start = Math.random() * Math.PI * 2; // 키워드를 빙 둘러싸게 (방향은 매번 조금 다르게)
    chosen.forEach((l, j) => {
      const lbase = Math.min(26 + 12 * Math.sqrt(l.posts / mx), base * 0.7); // 연계 단어는 항상 키워드보다 작게
      const ln: Node = { kind: 'link', word: l.word, posts: l.posts, parent: kn, x: 0, y: 0, fixed: false, fs: LINK_FS, ...shape(l.word, lbase) };
      ln.rx = ln.ry = Math.min(Math.max(ln.rx, textWidth(l.word, LINK_FS) / 2 + 12), kn.rx * 0.9);
      if (textWidth(l.word, LINK_FS) / 2 + 10 > ln.rx) ln.fs = Math.max(15, (LINK_FS * (ln.rx - 10) * 2) / textWidth(l.word, LINK_FS));
      const a = start + (Math.PI * 2 * j) / chosen.length + (Math.random() - 0.5) * 0.5;
      const d = edgeDist(kn, a) + LINK_GAP + ln.rx;
      ln.x = kn.x + Math.cos(a) * d;
      ln.y = kn.y + Math.sin(a) * d;
      nodes.push(ln);
      edges.push([kn, ln]);
    });
  });
  // 겹침 풀기: 타원을 원으로 근사해 연계 노드만 밀어내고, 자기 키워드 쪽으로 살짝 당겨 둘러싼 모양 유지
  const R = (n: Node) => (n.rx * 1.1 + n.ry) / 2 + NODE_PAD;
  for (let it = 0; it < 200; it++) {
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a + 1; b < nodes.length; b++) {
        const p = nodes[a];
        const q = nodes[b];
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const min = R(p) + R(q) + 6;
        if (dist >= min) continue;
        const s = (min - dist) / dist;
        if (!p.fixed && !q.fixed) {
          p.x -= (dx * s) / 2;
          p.y -= (dy * s) / 2;
          q.x += (dx * s) / 2;
          q.y += (dy * s) / 2;
        } else if (!q.fixed) {
          q.x += dx * s;
          q.y += dy * s;
        } else if (!p.fixed) {
          p.x -= dx * s;
          p.y -= dy * s;
        }
      }
    }
    for (const n of nodes) {
      if (n.fixed || !n.parent) continue;
      const p = n.parent;
      const want = edgeDist(p, Math.atan2(n.y - p.y, n.x - p.x)) + LINK_GAP + n.rx;
      const dx = n.x - p.x;
      const dy = n.y - p.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      if (dist > want) {
        const s = (0.08 * (dist - want)) / dist;
        n.x -= dx * s;
        n.y -= dy * s;
      }
      n.x = Math.min(W - PAD - n.rx - 6, Math.max(PAD + n.rx + 6, n.x));
      n.y = Math.min(H - PAD - n.ry - 6, Math.max(PAD + n.ry + 6, n.y));
    }
  }
  return { nodes, edges };
}

/** 노드 가장자리에서 가장자리까지 잇는 선 (너무 가까우면 그리지 않는다) */
function edgeLine([a, b]: [Node, Node]) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const da = edgeDist({ rx: a.rx + 2, ry: a.ry + 2 }, ang - (a.rot * Math.PI) / 180);
  const db = edgeDist({ rx: b.rx + 2, ry: b.ry + 2 }, ang + Math.PI - (b.rot * Math.PI) / 180);
  if (Math.hypot(b.x - a.x, b.y - a.y) <= da + db + 4) return null;
  return { x1: a.x + Math.cos(ang) * da, y1: a.y + Math.sin(ang) * da, x2: b.x - Math.cos(ang) * db, y2: b.y - Math.sin(ang) * db };
}

type View = { season: string; kws: Keyword[]; layout: Layout; n: number; narrow: boolean };

export function SeasonTrend() {
  // 계절마다 섞은 대기열. 탭을 바꿨다 돌아와도 이어진다
  const queues = useRef<Record<string, Keyword[]>>({});
  const nextKeywords = (s: string): Keyword[] => {
    const list = DATA[s] ?? [];
    if (list.length <= MAX_KW) return shuffle(list);
    const picked: Keyword[] = [];
    while (picked.length < MAX_KW) {
      if (!queues.current[s]?.length) queues.current[s] = shuffle(list).filter((k) => !picked.includes(k));
      picked.push(queues.current[s].shift() as Keyword);
    }
    return picked;
  };
  const build = (s: string, n: number, narrow = isNarrow()): View => {
    const kws = nextKeywords(s);
    return { season: s, kws, layout: kws.length ? layout(s, kws, narrow) : { nodes: [], edges: [] }, n, narrow };
  };
  // 첫 화면: 대기열을 새로 만들고 앞의 3개를 보여 준다 (두 번 불려도 대기열을 다시 만들 뿐이라 결과가 같다)
  const [view, setView] = useState<View>(() => {
    const s = SEASONS[0];
    const list = shuffle(DATA[s] ?? []);
    queues.current[s] = list.slice(MAX_KW);
    const kws = list.slice(0, MAX_KW);
    const narrow = isNarrow();
    return { season: s, kws, layout: kws.length ? layout(s, kws, narrow) : { nodes: [], edges: [] }, n: 0, narrow };
  });
  // 화면 폭이 좁은 쪽 ↔ 넓은 쪽으로 넘어가면 같은 키워드로 다시 배치한다
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 760px)');
    const onChange = () =>
      setView((v) => (v.narrow === mq.matches ? v : { ...v, narrow: mq.matches, n: v.n + 1, layout: v.kws.length ? layout(v.season, v.kws, mq.matches) : v.layout }));
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const canvas = view.narrow ? CANVAS.narrow : CANVAS.wide;
  const [spin, setSpin] = useState(0);
  const [tip, setTip] = useState<{ x: number; y: number; lines: [string, string] } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // 대기열은 누를 때 한 번만 꺼낸다 (setState 안에서 꺼내면 개발 모드에서 두 번 꺼내진다)
  const go = (s: string) => {
    setTip(null);
    setView(build(s, view.n + 1));
  };
  const season = view.season;
  const total = (DATA[season] ?? []).length;
  const seasonName = t(season);

  const showTip = (e: ReactMouseEvent, lines: [string, string]) => {
    const b = stageRef.current?.getBoundingClientRect();
    if (!b) return;
    setTip({ x: Math.min(e.clientX - b.left + 14, b.width - 190), y: e.clientY - b.top + 14, lines });
  };
  const tipOf = (n: Node): [string, string] =>
    n.kind === 'kw'
      ? [n.word, t('{s} 블로그 글 {n}개', { s: seasonName, n: n.posts })]
      : [n.word, t('‘{k}’ 글 중 {n}개에 함께 등장', { k: n.parent?.word ?? '', n: n.posts })];

  const { nodes, edges } = view.layout;
  const drawNode = (n: Node, i: number, delay: number) => {
    const id = `season-g${view.n}-${i}`;
    // 글로우: 가운데 민트에서 가장자리 흰색으로. 연계 단어는 거의 흰색에 옅은 민트만
    const lighten = n.kind === 'kw' ? 0 : 0.7;
    const kw = n.kind === 'kw';
    return (
      <g key={id}>
        <defs>
          <radialGradient id={id} cx="50%" cy="50%" r="50%">
            {STOPS.map((o) => (
              <stop
                key={o}
                offset={o}
                style={{ stopColor: `color-mix(in srgb, var(--season-glow), white ${Math.round((lighten + (1 - lighten) * o ** 1.3) * 100)}%)` }}
              />
            ))}
          </radialGradient>
        </defs>
        {/* 바깥 g = 등장 애니메이션, 안쪽 g = 기울기 (CSS 애니메이션이 SVG 회전을 덮어쓰지 않게 분리) */}
        <g
          className={styles.node}
          style={{ transformOrigin: `${n.x}px ${n.y}px`, animationDelay: `${delay}ms` }}
          onMouseMove={(e) => showTip(e, tipOf(n))}
          onMouseLeave={() => setTip(null)}
        >
          <g transform={`rotate(${n.rot} ${n.x} ${n.y})`}>
            <ellipse cx={n.x} cy={n.y} rx={n.rx} ry={n.ry} fill={`url(#${id})`} className={kw ? styles.glowKw : styles.glowLink} />
            <ellipse
              cx={n.x}
              cy={n.y}
              rx={n.rx}
              ry={n.ry}
              className={kw ? styles.ringKw : styles.ringLink}
              pathLength={100}
              strokeDasharray={n.dash.array}
              strokeDashoffset={n.dash.offset}
            />
          </g>
          <text x={n.x} y={n.y + n.fs * 0.36} textAnchor="middle" fontSize={n.fs} className={n.kind === 'kw' ? styles.kwText : styles.linkText}>
            {n.word}
          </text>
        </g>
      </g>
    );
  };

  return (
    <article className={`${box.box} ${styles.board}`} data-reveal="" aria-label={t('계절 트렌드 분석 보드')}>
      <div className={box.infoHead}>
        <h3 className={box.boxTitle}>{t('계절 트렌드')}</h3>
        <HowToRead
          lines={[
            t('큰 동그라미는 그 계절 블로그 제목에 두드러지게 많이 나온 음식 키워드예요.'),
            t('크기가 클수록 그 계절에 이 키워드가 제목에 들어간 글이 많아요.'),
            t('작은 동그라미는 그 글 본문에 함께 자주 나온 단어예요.'),
          ]}
        />
        <span className={box.source}>{t('2024–2026 네이버 블로그 글 기준')}</span>
      </div>
      <p className={box.boxSub}>{t('계절마다 많이 쓰인 음식 키워드와 연관 단어를 모아 봤어요.')}</p>

      <div className={styles.controls}>
        <p className={styles.sub}>
          {t('{s} 키워드 {total}개 중 {n}개', { s: seasonName, total, n: view.kws.length })}
        </p>
        <div className={styles.ctrl}>
          <div role="tablist" aria-label={t('계절 선택')} className={styles.tabs}>
            {SEASONS.map((s) => (
              <button key={s} type="button" role="tab" aria-selected={s === season} onClick={() => go(s)}>
                {t(s)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={styles.refresh}
            aria-label={t('새로고침: 다른 키워드 보기')}
            title={t('새로고침')}
            onClick={() => {
              setSpin((x) => x + 1);
              go(season);
            }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: `rotate(${spin * 360}deg)` }}>
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
          </button>
        </div>
      </div>

      <div className={styles.stage} ref={stageRef} style={{ aspectRatio: `${canvas.w} / ${canvas.h}` }}>
        <svg key={view.n} viewBox={`0 0 ${canvas.w} ${canvas.h}`} role="img" aria-label={t('트렌드 키워드와 연계 단어 연관어 네트워크')}>
          {!nodes.length ? (
            <text x={canvas.w / 2} y={canvas.h / 2} textAnchor="middle" className={styles.empty}>
              {t('이 계절의 트렌드 데이터가 없습니다')}
            </text>
          ) : (
            <>
              {/* 그리는 순서: 연결선 → 연계 단어 → 키워드 */}
              <g>
                {edges.map((e, j) => {
                  const l = edgeLine(e);
                  return l && <line key={j} {...l} className={styles.edge} style={{ animationDelay: `${250 + j * 30}ms` }} />;
                })}
              </g>
              <g>{nodes.map((n, i) => (n.kind === 'link' ? drawNode(n, i, 200 + i * 35) : null))}</g>
              <g>{nodes.map((n, i) => (n.kind === 'kw' ? drawNode(n, i, 0) : null))}</g>
            </>
          )}
        </svg>
        {tip && (
          <div className={styles.tip} style={{ left: tip.x, top: tip.y }} aria-hidden="true">
            <b>{tip.lines[0]}</b>
            <span>{tip.lines[1]}</span>
          </div>
        )}
      </div>

      <div className={styles.legend}>
        <span>
          <i className={styles.keyKw} />
          {t('트렌드 키워드 · 크기 = 글 수')}
        </span>
        <span>
          <i className={styles.keyLink} />
          {t('연계 단어')}
        </span>
      </div>
    </article>
  );
}
