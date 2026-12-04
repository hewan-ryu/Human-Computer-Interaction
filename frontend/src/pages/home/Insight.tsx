/**
 * 홈 아래 분석 대시보드 (#insight, 사이드바 "분석"으로도 온다).
 * 데이터는 분석 팀 결과(저장소 루트 zip)를 scripts/build_insight_data.py로 모은 insightData.json (집계 숫자만).
 * 1. 유형 분석: 음식 글이 어디서(장소) · 무엇을(음식) 다뤘는지 도넛 2개
 * 2. 키워드 분석: 트렌드 키워드를 골라 블로그 언급 비율과 검색 지수를 한 그래프에 (각각 최고 = 100으로 맞춰 모양 비교)
 * 3. 생명주기 타임라인: 쇼핑 관심도가 정점의 20% 이상이던 기간을 키워드마다 막대로
 * 4. 계절 트렌드: 계절마다 두드러진 음식 키워드와 함께 나온 단어를 연관어 네트워크로 (SeasonTrend.tsx)
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import raw from './insightData.json';
import styles from './Insight.module.css';
import { t } from '../../i18n';
import { HowToRead } from './HowToRead';
import { SeasonTrend } from './SeasonTrend';

type Count = { name: string; count: number };
type Keyword = {
  name: string;
  recommended: boolean;
  blogPosts: number;
  definition: string;
  blog: (number | null)[];
  bloggers: (number | null)[];
  search: (number | null)[];
  partial: boolean[];
};
type Life = { name: string; start: string; peak: string; end: string; weeks: number; ongoing: boolean; leftCut: boolean };
type Data = {
  types: { posts: number; bloggers: number; where: Count[]; what: Count[] };
  periods: { blog: string; search: string };
  months: string[];
  keywords: Keyword[];
  lifecycle: {
    items: Life[];
    range: [string, string];
    finished: { n: number; avg: number; longest: [string, number]; shortest: [string, number] };
    ongoing: number;
    leftCut: number;
  };
};
const data = raw as unknown as Data;

/** '2026-03' → '26.03' */
const ym = (m: string) => `${m.slice(2, 4)}.${m.slice(5, 7)}`;
/** '2026-06' → '2026년 6월' (영어 'Jun 2026') */
const yearMonth = (m: string) => t('{y}년 {m}', { y: m.slice(0, 4), m: t(MONTHS[Number(m.slice(5, 7)) - 1]) });
const fmt = (n: number, d = 1) => (Number.isInteger(n) ? String(n) : n.toFixed(d));

/** 키워드 분석에 보일 칩: 들어올 때(새로고침할 때)마다 무작위 4개 */
const CHIP_COUNT = 4;
function pickRandom(names: string[], n: number): string[] {
  const xs = [...names];
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs.slice(0, n);
}

export function Insight() {
  const [shown] = useState(() => pickRandom(data.keywords.map((k) => k.name), CHIP_COUNT));
  const [keyword, setKeyword] = useState(() => shown[0] ?? '');
  // 내려오면 박스가 차례로 떠오른다 (data-reveal → "on"). 홈으로 올라가며 지운 뒤 다시 내려오면 또 떠오르도록 계속 지켜본다
  const rootRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const items = rootRef.current?.querySelectorAll<HTMLElement>('[data-reveal]') ?? [];
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting || rootRef.current?.dataset.leaving) continue;
          (e.target as HTMLElement).dataset.reveal = 'on';
        }
      },
      { threshold: 0.12 },
    );
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <section id="insight" aria-label={t('분석')} className={styles.insight} ref={rootRef}>
      <div className={styles.inner}>
        <header className={styles.head} data-reveal="">
          {/* 웹 페이지 머리처럼: 질문 한 줄 제목 → 설명 */}
          <h2 className={styles.title}>{t('올해 푸드 분야 네이버 메이트들의 글은 어땠을까요?')}</h2>
          <p className={styles.sub}>{t('네이버 푸드 블로그 글과 검색·쇼핑 데이터로 본 요즘 음식 글 흐름이에요.')}</p>
        </header>
        <Types />
        <KeywordTrend name={keyword} names={shown} onPick={setKeyword} />
        <Lifecycle />
        <SeasonTrend />
      </div>
    </section>
  );
}

/* ================================================================ 1. 유형 분석 */
/** 도넛 조각 색: 큰 비율 순서대로 --chart-1 ~ 5, "그 외"는 늘 --chart-other (global.css) */
const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
const colorOf = (name: string, i: number) => (name === '그 외' ? 'var(--chart-other)' : CHART_COLORS[i % CHART_COLORS.length]);
const UNCLEAR = '불명확';
const OTHERS = '그 외';

function Types() {
  const { where, what } = data.types;
  return (
    <article className={styles.box} data-reveal="">
      <div className={styles.infoHead}>
        <h3 className={styles.boxTitle}>{t('유형 분석')}</h3>
      </div>
      <p className={styles.boxSub}>{t('다른 블로거들의 음식 글을 장소와 음식 종류로 나눠 봤어요.')}</p>
      <div className={styles.typeGrid}>
        <DonutCard title={t('장소 유형')} rows={where} />
        <DonutCard title={t('음식 유형')} rows={what} />
      </div>
    </article>
  );
}

/** 큰 항목 5개 + 나머지는 '그 외'. '그 외'에 마우스를 올리면 카드 위에 패널이 떠서 안에 든 항목을 같은 도넛으로 보여 준다. '불명확'은 비율에서 뺀다. */
function DonutCard({ title, rows }: { title: string; rows: Count[] }) {
  const known = rows.filter((r) => r.name !== UNCLEAR);
  const total = known.reduce((a, r) => a + r.count, 0) || 1;
  const top = known.slice(0, 5);
  const rest = known.slice(5);
  const restSum = rest.reduce((a, r) => a + r.count, 0);
  const slices = rest.length ? [...top, { name: OTHERS, count: restSum }] : top;
  const [open, setOpen] = useState(false);
  const pct = (n: number) => `${fmt(Math.round((n / total) * 1000) / 10)}%`;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <section className={styles.donutCard} onMouseLeave={() => setOpen(false)}>
      <h4 className={styles.cardTitle}>{title}</h4>
      <Donut
        slices={slices}
        pctOf={pct}
        ariaLabel={t('{title} 비율', { title })}
        isOpenable={(name) => name === OTHERS && rest.length > 0}
        onOpen={() => setOpen(true)}
      />
      {open && (
        // 패널 도넛: '그 외' 안에서의 크기로 그리고, 비율은 전체 기준으로 적는다 (본 도넛과 같은 숫자). 패널 밖으로 나가면 닫힌다
        <div className={styles.othersPanel} role="region" aria-label={t('{title} 그 외 비율', { title })} onMouseLeave={() => setOpen(false)}>
          <Donut slices={rest} pctOf={pct} ariaLabel={t('{title} 그 외 비율', { title })} />
        </div>
      )}
    </section>
  );
}

type DonutProps = {
  slices: Count[];
  pctOf: (count: number) => string;
  ariaLabel: string;
  /** 마우스를 올리면(또는 누르거나 키보드로 고르면) 더 볼 수 있는 조각 ('그 외') */
  isOpenable?: (name: string) => boolean;
  onOpen?: () => void;
};

/** 모서리를 살짝 둥글린 도넛 + 선으로 빼낸 라벨 (이름 · 비율). 조각이나 라벨에 마우스를 올리면 그 조각만 또렷해진다 */
function Donut({ slices, pctOf, ariaLabel, isOpenable = () => false, onOpen }: DonutProps) {
  const [hover, setHover] = useState<string | null>(null);
  const sum = slices.reduce((a, s) => a + s.count, 0) || 1;
  const CX = 250;
  const CY = 150;
  const RI = 50; // 안쪽 반지름
  const RO = 90; // 바깥 반지름
  const at = (rad: number, a: number) => [CX + rad * Math.cos(a), CY + rad * Math.sin(a)] as const;
  const P = (rad: number, a: number) => at(rad, a).map((v) => v.toFixed(2)).join(' ');
  /** 모서리 반지름 cr인 고리 조각 (각 모서리는 원래 꼭짓점을 조절점으로 한 곡선) */
  const sector = (b: number, e: number) => {
    const ang = e - b;
    const cr = Math.max(0, Math.min(7, (ang * RI) / 2 - 0.5, (RO - RI) / 2));
    const big = ang > Math.PI ? 1 : 0;
    const ob = cr / RO;
    const ib = cr / RI;
    return [
      `M${P(RO - cr, b)}`,
      `Q${P(RO, b)} ${P(RO, b + ob)}`,
      `A${RO} ${RO} 0 ${big} 1 ${P(RO, e - ob)}`,
      `Q${P(RO, e)} ${P(RO - cr, e)}`,
      `L${P(RI + cr, e)}`,
      `Q${P(RI, e)} ${P(RI, e - ib)}`,
      `A${RI} ${RI} 0 ${big} 0 ${P(RI, b + ib)}`,
      `Q${P(RI, b)} ${P(RI + cr, b)}`,
      'Z',
    ].join(' ');
  };
  let a0 = -Math.PI / 2;
  const arcs = slices.map((s, i) => {
    const ang = (s.count / sum) * Math.PI * 2;
    const a1 = a0 + ang;
    const mid = (a0 + a1) / 2;
    const d = sector(a0, ang >= Math.PI * 2 - 0.001 ? a1 - 0.001 : a1);
    a0 = a1;
    return { s, d, mid, tone: colorOf(s.name, i) };
  });
  const label = (name: string) => (name === OTHERS ? t(OTHERS) : name);

  // 라벨: 조각 가운데에서 선을 밖으로 빼고, 꺾어서 옆으로 이름 · 비율. 같은 쪽 라벨끼리는 겹치지 않게 민다
  const GAP = 32;
  const placed = arcs.map((a) => {
    const right = Math.cos(a.mid) >= 0;
    const [x1, y1] = at(RO + 3, a.mid);
    const [x2, y2] = at(RO + 16, a.mid);
    return { ...a, right, x1, y1, x2, y2, y: y2 };
  });
  for (const side of [true, false]) {
    const xs = placed.filter((p) => p.right === side).sort((p, q) => p.y - q.y);
    for (let k = 1; k < xs.length; k++) xs[k].y = Math.max(xs[k].y, xs[k - 1].y + GAP);
    const over = xs.length ? xs[xs.length - 1].y - (CY + 130) : 0;
    if (over > 0) xs.forEach((p) => (p.y -= over));
    for (let k = xs.length - 2; k >= 0; k--) xs[k].y = Math.min(xs[k].y, xs[k + 1].y - GAP);
    // 한쪽으로만 밀면 작은 조각이 몰린 곳의 선이 서로 엇갈린다: 묶음 전체를 조각 높이 쪽으로 가운데 맞춤
    if (!xs.length) continue;
    let shift = xs.reduce((acc, p) => acc + (p.y2 - p.y), 0) / xs.length;
    shift = Math.min(Math.max(shift, 20 - xs[0].y), CY + 130 - xs[xs.length - 1].y);
    xs.forEach((p) => (p.y += shift));
  }
  const press = (name: string) => isOpenable(name) && onOpen?.();

  return (
    <svg viewBox="0 0 500 300" className={styles.donut} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
      {placed.map(({ s, d, tone, mid }) => (
        <path
          key={s.name}
          d={d}
          className={isOpenable(s.name) ? `${styles.arc} ${styles.arcOpen}` : styles.arc}
          style={{
            fill: tone, // CSS 변수는 style로 넣어야 svg에서 읽힌다
            opacity: hover && hover !== s.name ? 0.35 : 1,
            transform: hover === s.name ? `translate(${(5 * Math.cos(mid)).toFixed(1)}px, ${(5 * Math.sin(mid)).toFixed(1)}px)` : 'none',
          }}
          onMouseEnter={() => (setHover(s.name), press(s.name))}
          onClick={() => press(s.name)}
        />
      ))}
      {placed.map((p) => {
        const lx = p.right ? CX + RO + 34 : CX - RO - 34;
        // 선은 조각에서 꺾이는 점까지 곧게, 거기서 한 번만 꺾어 라벨로. 꺾이는 점을 한쪽 세로줄에 모아 이웃 선과 엇갈리지 않게 한다
        const ex = p.right ? Math.max(p.x2, lx - 14) : Math.min(p.x2, lx + 14);
        const on = hover === p.s.name;
        const openable = isOpenable(p.s.name);
        return (
          <g
            key={`l-${p.s.name}`}
            className={openable ? `${styles.callout} ${styles.calloutOpen}` : styles.callout}
            style={{ opacity: hover && !on ? 0.4 : 1 }}
            onMouseEnter={() => (setHover(p.s.name), press(p.s.name))}
            onClick={() => press(p.s.name)}
            onFocus={() => press(p.s.name)}
            role={openable ? 'button' : undefined}
            tabIndex={openable ? 0 : undefined}
            aria-label={openable ? t('{name} 자세히 보기', { name: label(p.s.name) }) : undefined}
            onKeyDown={(e) => openable && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), press(p.s.name))}
          >
            <polyline points={`${p.x1},${p.y1} ${ex},${p.y} ${lx + (p.right ? -4 : 4)},${p.y}`} className={styles.leader} />
            <text x={lx} y={p.y - 2} textAnchor={p.right ? 'start' : 'end'} className={on ? styles.calloutNameOn : styles.calloutName}>
              {label(p.s.name)}
            </text>
            <text x={lx} y={p.y + 14} textAnchor={p.right ? 'start' : 'end'} className={styles.calloutPct}>
              {pctOf(p.s.count)}
            </text>
          </g>
        );
      })}
      {hover && (
        <text x={CX} y={CY + 5} textAnchor="middle" className={styles.donutName}>
          {label(hover)}
        </text>
      )}
    </svg>
  );
}

/* ================================================================ 2. 키워드 분석 */
const CW = 720;
const CH = 260;
const L = 36;
const Rr = 16;
const TOP = 16;
const BOT = 222;

function KeywordTrend({ name, names, onPick }: { name: string; names: string[]; onPick: (name: string) => void }) {
  const k = data.keywords.find((x) => x.name === name) ?? data.keywords[0];
  const months = data.months;
  const [hover, setHover] = useState<number | null>(null);

  const stats = useMemo(() => {
    const best = (xs: (number | null)[]) => {
      let at = -1;
      xs.forEach((v, i) => {
        if (v != null && (at < 0 || v > (xs[at] as number))) at = i;
      });
      return at;
    };
    const b = best(k.blog);
    const s = best(k.search);
    return { b, s, stage: stageOf(k.search, k.partial) };
  }, [k]);

  if (!k) return null;
  const chips = data.keywords.filter((x) => names.includes(x.name));
  /** ←/→로 옆 키워드를 고르고 그 탭으로 포커스를 옮긴다 */
  const moveTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = chips.findIndex((x) => x.name === k.name);
    const next = chips[(i + (e.key === 'ArrowRight' ? 1 : chips.length - 1)) % chips.length];
    if (!next) return;
    const list = e.currentTarget; // 이벤트가 끝나면 currentTarget이 비므로 미리 잡아 둔다
    onPick(next.name);
    requestAnimationFrame(() => list.querySelector<HTMLButtonElement>(`[data-name="${CSS.escape(next.name)}"]`)?.focus());
  };
  const n = months.length;
  const X = (i: number) => L + (i * (CW - L - Rr)) / (n - 1);
  const norm = (xs: (number | null)[]) => {
    const max = Math.max(...xs.filter((v): v is number => v != null), 0);
    return xs.map((v) => (v == null || max === 0 ? null : (v / max) * 100));
  };
  const blogN = norm(k.blog);
  const searchN = norm(k.search);
  const Y = (v: number) => BOT - (v / 100) * (BOT - TOP);
  const path = (xs: (number | null)[]) => {
    let d = '';
    let pen = false;
    xs.forEach((v, i) => {
      if (v == null) return void (pen = false);
      d += `${pen ? ' L' : ' M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  return (
    <article className={`${styles.box} ${styles.kwBox}`} id="insight-keyword" data-reveal="">
      <div className={styles.infoHead}>
        <h3 className={styles.boxTitle}>{t('키워드 분석')}</h3>
        <HowToRead
          lines={[
            t('두 선은 각각 가장 높은 달을 100으로 맞춰 모양만 비교해요.'),
            t('블로그 언급 비율은 그달 음식 글 중 이 키워드를 쓴 글의 비율이에요.'),
            ...(k.partial.some(Boolean) ? [t('* 표시 달은 아직 다 모으지 못한 달이에요.')] : []),
          ]}
        />
        <span className={styles.source}>{t('네이버 블로그 음식 글 · 데이터랩 통합검색 기준')}</span>
      </div>
      <p className={styles.boxSub}>{t('음식 키워드가 블로그와 검색에서 언제 뜨거웠는지 달별로 봤어요.')}</p>

      {/* 세그먼트 탭 (메모 화면과 같은 모양). 좌우 화살표로 옮겨 고른다 */}
      <div role="tablist" aria-label={t('키워드 선택')} className={styles.seg} onKeyDown={moveTab}>
        {chips.map((x) => {
          const on = x.name === k.name;
          return (
            <button
              key={x.name}
              type="button"
              role="tab"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              data-name={x.name}
              className={[styles.segItem, on ? styles.segOn : '', x.recommended ? '' : styles.segThin].join(' ')}
              onClick={() => onPick(x.name)}
            >
              {x.name}
            </button>
          );
        })}
      </div>

      <div className={`${styles.stats} ${styles.stats3}`}>
        <Stat label={t('블로그 언급 비율 최고')} value={stats.b >= 0 ? `${fmt(k.blog[stats.b] as number, 2)}%` : '—'} meta={stats.b >= 0 ? yearMonth(months[stats.b]) : ''} />
        <Stat label={t('검색 지수 최고 (월평균)')} value={stats.s >= 0 ? fmt(k.search[stats.s] as number) : '—'} meta={stats.s >= 0 ? yearMonth(months[stats.s]) : ''} />
        <Stat label={t('지금 단계')} value={t(stats.stage.label)} meta={t(stats.stage.why)} badge />
      </div>

      <div className={styles.chartWrap} onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${CW} ${CH}`} className={styles.chart} role="img" aria-label={t('{k} 월별 블로그 언급 비율과 검색 지수', { k: k.name })}>
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={L} x2={CW - Rr} y1={Y(v)} y2={Y(v)} className={v === 0 ? styles.axis : styles.grid} />
              <text x={L - 8} y={Y(v) + 4} textAnchor="end" className={styles.tick}>
                {v}
              </text>
            </g>
          ))}
          {hover != null && <line x1={X(hover)} x2={X(hover)} y1={TOP} y2={BOT} className={styles.guide} />}
          <path d={path(searchN)} className={styles.searchLine} />
          <path d={path(blogN)} className={styles.blogLine} />
          {searchN.map((v, i) => (v == null ? null : <circle key={`s${i}`} cx={X(i)} cy={Y(v)} r={hover === i ? 5 : 3} className={styles.searchPt} />))}
          {blogN.map((v, i) => (v == null ? null : <circle key={`b${i}`} cx={X(i)} cy={Y(v)} r={hover === i ? 5 : 3.2} className={styles.blogPt} />))}
          {months.map((m, i) => (
            <text key={m} x={X(i)} y={BOT + 22} textAnchor="middle" className={styles.tick}>
              {ym(m)}
              {k.partial[i] ? '*' : ''}
            </text>
          ))}
          {months.map((m, i) => (
            <rect
              key={`h${m}`}
              x={X(i) - (CW - L - Rr) / (n - 1) / 2}
              y={TOP}
              width={(CW - L - Rr) / (n - 1)}
              height={BOT - TOP}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
        {hover != null && (
          <div className={styles.tip} style={{ left: `${(X(hover) / CW) * 100}%` }}>
            <b>{ym(months[hover])}</b>
            <span>
              <i className={styles.keyBlog} />
              {t('블로그 언급')} {k.blog[hover] == null ? t('데이터 없음') : `${fmt(k.blog[hover] as number, 2)}%`}
            </span>
            <span>
              <i className={styles.keySearch} />
              {t('검색 지수')} {k.search[hover] == null ? t('데이터 없음') : fmt(k.search[hover] as number, 2)}
            </span>
          </div>
        )}
      </div>
      <div className={styles.legendLine}>
        <span>
          <i className={styles.keyBlog} />
          {t('블로그 언급 비율')}
        </span>
        <span>
          <i className={styles.keySearch} />
          {t('네이버 검색 지수')}
        </span>
      </div>
      {!k.recommended && <p className={styles.thinNote}>{t('언급한 블로거가 적어서 흐름이 정확하지 않을 수 있어요.')}</p>}
    </article>
  );
}

/** 지금 단계: 검색 지수로 단순하게 정한다 (마지막으로 다 모은 달 기준) */
function stageOf(search: (number | null)[], partial: boolean[]): { label: string; why: string } {
  let last = search.length - 1;
  while (last > 0 && (partial[last] || search[last] == null)) last--;
  const vals = search.slice(0, last + 1).filter((v): v is number => v != null);
  const peak = Math.max(...vals, 0);
  const now = search[last] ?? 0;
  const prev = search[last - 1] ?? 0;
  if (peak === 0) return { label: '판단 어려움', why: '검색 데이터가 없어요' };
  const r = now / peak;
  if (r >= 0.8) return { label: '정점', why: '검색이 가장 많을 때와 비슷해요' };
  if (now > prev * 1.2 && r >= 0.2) return { label: '상승', why: '지난달보다 검색이 늘었어요' };
  if (r < 0.1) return { label: '잠잠', why: '검색이 정점의 10%도 안 돼요' };
  return { label: '하락', why: '정점보다 검색이 줄었어요' };
}

function Stat({ label, value, meta, badge }: { label: string; value: string; meta: string; badge?: boolean }) {
  // "블로그 언급 비율 최고 0.58%"처럼 이름과 값을 한 줄에 같은 크기로, 아래 줄에 날짜·설명
  return (
    <div className={styles.stat}>
      <p className={styles.statHead}>
        <span>{label}</span> {badge ? <span className={styles.statBadge}>{value}</span> : <b>{value}</b>}
      </p>
      <span className={styles.statMeta}>{meta}</span>
    </div>
  );
}

/* ================================================================ 3. 생명주기 */
/** 생명주기 타임라인: 막대 = 쇼핑 관심도가 정점의 20% 이상인 기간, 동그라미 = 정점. 막대는 누를 수 없다 (마우스를 올리면 설명만) */
const MONTHS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];
const WEEK_NAMES = ['첫째 주', '둘째 주', '셋째 주', '넷째 주', '다섯째 주'];
/** '2026-03-23' → '3월 넷째 주' (그달 몇째 주 = 날짜 ÷ 7 올림). 해가 다르면 앞에 '25년' 처럼 붙인다 */
function weekOf(d: string, withYear = false): string {
  const [y, m, day] = d.split('-').map(Number);
  const w = t(WEEK_NAMES[Math.min(4, Math.ceil(day / 7) - 1)]);
  // 달도 번역한다: '3월' → 영어 'Mar' (그래서 'Mar week 4')
  const md = t('{m} {w}', { m: t(MONTHS[m - 1]), w });
  return withYear ? t('{y}년 {md}', { y: String(y).slice(2), md }) : md;
}

function Lifecycle() {
  const { items, range, finished } = data.lifecycle;
  const [hover, setHover] = useState<string | null>(null);
  /** 툴팁 자리: 커서 바로 옆 (막대 칸 기준 px). 오른쪽에 자리가 없으면 커서 왼쪽에. 키보드 포커스면 null → 정점 옆 */
  const [cursor, setCursor] = useState<{ x: number; y: number; w: number } | null>(null);
  const follow = (e: ReactMouseEvent<HTMLElement>) => {
    const r = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    setCursor({ x: e.clientX - r.left, y: e.clientY - r.top, w: r.width });
  };
  const t0 = Date.parse(range[0]);
  const t1 = Date.parse(range[1]);
  const at = (d: string) => ((Date.parse(d) - t0) / (t1 - t0)) * 100;
  // 눈금: 홀수 달(1·3·5·7·9·11월) 1일, 범위 안에 있는 것만
  const ticks: string[] = [];
  for (let d = new Date(new Date(t0).getFullYear(), 0, 1); d.getTime() <= t1; d = new Date(d.getFullYear(), d.getMonth() + 2, 1)) {
    if (d.getTime() >= t0) ticks.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
  }
  const grid = ticks.map((d) => <span key={d} className={styles.tlGrid} style={{ left: `${at(d)}%` }} aria-hidden="true" />);

  return (
    <article className={`${styles.box} ${styles.tlBox}`} data-reveal="">
      <div className={styles.infoHead}>
        <h3 className={styles.boxTitle}>{t('생명주기 타임라인')}</h3>
        <HowToRead
          lines={[
            t('막대는 쇼핑 관심도가 정점의 20% 이상이었던 기간이에요.'),
            t('동그라미는 쇼핑 관심도가 가장 높았던 주예요.'),
          ]}
        />
        <span className={styles.source}>{t('네이버 데이터랩 쇼핑인사이트 기준')}</span>
      </div>
      <p className={styles.boxSub}>{t('음식 유행이 얼마나 오래 이어지는지 봤어요.')}</p>

      <div className={styles.tlStats}>
        <div>
          <p>
            <span>{t('평균 지속')}</span> <b>{t('{n}주', { n: fmt(finished.avg) })}</b>
          </p>
          <span>{t('끝난 {n}개 기준', { n: finished.n })}</span>
        </div>
        <div>
          <p>
            <span>{t('가장 길었던 키워드')}</span> <b>{t('{n}주', { n: finished.longest[1] })}</b>
          </p>
          <span>{finished.longest[0]}</span>
        </div>
        <div>
          <p>
            <span>{t('가장 짧았던 키워드')}</span> <b>{t('{n}주', { n: finished.shortest[1] })}</b>
          </p>
          <span>{finished.shortest[0]}</span>
        </div>
      </div>

      <div className={styles.timeline}>
        {items.map((x) => {
          const left = Math.max(0, at(x.start));
          const width = Math.max(1.2, Math.min(100, at(x.end)) - left);
          const yearly = x.start.slice(0, 4) !== x.end.slice(0, 4);
          const weeks = x.ongoing ? t('{n}주+', { n: x.weeks }) : t('{n}주', { n: x.weeks });
          const from = x.leftCut ? t('{w} 전부터 이어짐', { w: weekOf(x.start, yearly) }) : t('{w} 시작', { w: weekOf(x.start, yearly) });
          const to = x.ongoing ? t('아직 진행 중') : t('{w} 끝', { w: weekOf(x.end, yearly) });
          const peak = t('정점 {w}', { w: weekOf(x.peak, yearly) });
          const on = hover === x.name;
          return (
            <div key={x.name} className={on ? `${styles.tlRow} ${styles.tlRowOn}` : styles.tlRow}>
              <span className={styles.tlName}>{x.name}</span>
              <div className={styles.tlTrack}>
                {grid}
                <span
                  role="img"
                  tabIndex={0}
                  className={[styles.tlBar, x.ongoing ? styles.tlOngoing : '', x.leftCut ? styles.tlCut : ''].join(' ')}
                  style={{ left: `${left}%`, width: `${width}%` }}
                  aria-label={`${x.name} · ${weeks}. ${from}, ${to}, ${peak}`}
                  onMouseEnter={(e) => {
                    follow(e);
                    setHover(x.name);
                  }}
                  onMouseMove={follow}
                  onMouseLeave={() => {
                    setHover(null);
                    setCursor(null);
                  }}
                  onFocus={() => setHover(x.name)}
                  onBlur={() => setHover(null)}
                >
                  <span className={styles.tlPeak} style={{ left: `${((at(x.peak) - left) / width) * 100}%` }} aria-hidden="true" />
                  {x.ongoing && <span className={styles.tlMore} aria-hidden="true" />}
                  <span className={styles.tlLabel} aria-hidden="true">{weeks}</span>
                </span>
                {on && (
                  // 커서 바로 오른쪽 아래에 뜬다. 오른쪽에 자리가 없으면 커서 왼쪽에
                  <div
                    className={styles.tlTip}
                    style={
                      cursor
                        ? cursor.x > cursor.w - 240
                          ? { right: cursor.w - cursor.x + 14, top: cursor.y + 14 }
                          : { left: cursor.x + 14, top: cursor.y + 14 }
                        : { left: `calc(${at(x.peak)}% + 14px)`, top: 'calc(50% + 10px)' }
                    }
                    aria-hidden="true"
                  >
                    <b>{x.name} · {weeks}</b>
                    <span>{from}</span>
                    <span>{to}</span>
                    <span>{peak}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div className={styles.tlRow} aria-hidden="true">
          <span />
          <div className={`${styles.tlTrack} ${styles.tlAxis}`}>
            {ticks.map((d) => (
              <span key={d} style={{ left: `${at(d)}%` }}>
                {ym(d)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className={styles.tlLegend}>
        <span>
          <i className={styles.keyDone} />
          {t('끝남')}
        </span>
        <span>
          <i className={styles.keyOngoing} />
          {t('진행 중')}
        </span>
        <span>
          <i className={styles.keyPeak} />
          {t('정점')}
        </span>
      </div>
      <p className={styles.tlFoot}>{t('진행 중이거나 시작이 잘린 키워드는 평균에서 뺐어요.')}</p>
    </article>
  );
}
