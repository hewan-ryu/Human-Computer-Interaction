/**
 * Bloex 로고. 마크(B + 펜촉, src/assets/bloex-mark.svg와 같은 그림)와 워드마크(마크 + "loex").
 * 크기는 모두 글자 크기(em) 기준이라 font-size만 바꾸면 비율이 유지된다.
 * - 마크 높이 = 대문자 높이(0.7em)의 110%. B 본체 아래가 기준선, 펜촉만 기준선 아래로 내려간다.
 */
import styles from './BloexLogo.module.css';

const BODY =
  'M24.5 24A6 6 0 0 1 30.5 18H36.5V78H24.5Z M40.5 18H58A14.5 14.5 0 0 1 58 47H40.5Z M48.5 26H58A6.5 6.5 0 0 1 58 39H48.5Z M40.5 51H62A13.5 13.5 0 0 1 62 78H40.5Z M48.5 59H62A5.5 5.5 0 0 1 62 70H48.5Z';
const NIB = 'M24.5 81H36.5L30.5 94Z';

/** 마크만. 장식이라 기본은 aria-hidden. 크기는 className으로 정한다 */
export function BloexMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="24 18 52 76" aria-hidden="true" focusable="false">
      <path fill="#161816" fillRule="evenodd" d={BODY} />
      <path fill="#5E8A4E" d={NIB} />
    </svg>
  );
}

/** 워드마크: 마크 + "loex". 화면 읽기 프로그램에는 "Bloex" 한 단어로 읽힌다 */
export function BloexWordmark({ className }: { className?: string }) {
  return (
    <span role="img" aria-label="Bloex" className={`${styles.wordmark} ${className ?? ''}`}>
      <BloexMark className={styles.mark} />
      <span aria-hidden="true">loex</span>
    </span>
  );
}
