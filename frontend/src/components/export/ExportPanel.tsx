import { useEffect, useRef, useState } from 'react';
import { isImageBlock, type BackendArticle } from '../../api/types';
import { buildArticleExport, checkImages, copyText, extensionMessage } from '../../lib/naverExport';
import { t } from '../../i18n';
import { Icon } from '../Icon';
import styles from '../../pages/done/Done.module.css';

const GUIDE_EVENT = 'open-extension-guide';
const openExtensionGuide = () => window.dispatchEvent(new Event(GUIDE_EVENT));

type Props = { article: BackendArticle; disabled: boolean };
export function ExportPanel({ article, disabled }: Props) {
  const [status, setStatus] = useState('');
  /** 확장 프로그램이 없을 때: 안내 문구 옆에 [설치 안내 보기] */
  const [needsInstall, setNeedsInstall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fallback, setFallback] = useState('');
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(copyTimer.current); }; }, []);
  const bodyText = article.blocks.filter(block => !isImageBlock(block) && block.text.trim()).map(block => block.text).join('\n\n');
  const usable = !disabled && !busy;
  function error(e: unknown) {
    const code = e instanceof Error ? e.message : '';
    const install = code === 'UNAVAILABLE' || code === 'CONFIG' || code === 'NO_RESPONSE';
    setNeedsInstall(install);
    setStatus(install ? t('블로그로 내보내기는 Chrome 확장 프로그램을 설치해야 쓸 수 있어요. 아래 확장 프로그램 설정 안내를 보고 설치한 뒤 다시 눌러 주세요. 설치 없이 쓰려면 [본문 복사]를 이용해 주세요.') :
      code === 'IMAGE_LOAD' || code === 'IMAGE_URL' ? t('사진 주소나 접근 권한을 확인해주세요. 공개 HTTPS 이미지가 필요해요.') :
      code === 'CONTENT_SIZE' ? t('사진 용량이 커서 내보내지 못했어요. 사진을 줄인 뒤 다시 시도해주세요.') :
      code === 'IMAGE_UPLOAD' || code === 'IMAGE_POSITION' ? t('네이버 사진 업로드를 완료하지 못했어요. 입력된 본문과 사진을 확인해주세요. 자동 재시도는 하지 않아요.') :
      code === 'NONEMPTY' ? t('네이버 편집기에 이미 내용이 있어 입력을 중단했어요. 기존 글을 확인해주세요.') :
      code === 'TITLE' || code === 'BODY' || code === 'VERIFY' ? t('네이버 편집기에서 입력을 확인하지 못했어요. 확장 프로그램을 업데이트하고 새로 내보내주세요.') :
      code === 'BUSY' ? t('다른 내보내기가 진행 중이에요. 네이버 탭을 확인해주세요.') :
      t('내보내기를 확인하지 못했어요. 열린 네이버 탭에서 입력 상태를 확인한 뒤 다시 시도해주세요.'));
  }
  async function autoExport() {
    setBusy(true); setNeedsInstall(false); setStatus(t('확장 프로그램을 확인하는 중…'));
    try {
      await extensionMessage({ type: 'PING' });
      const content = await buildArticleExport(article);
      setStatus(t('사진을 확인하는 중…')); await checkImages(content);
      if (!alive.current) return;
      const id = crypto.randomUUID();
      await extensionMessage({ type: 'EXPORT', id, content });
      for (let i = 0; i < 310 && alive.current; i++) {
        const result = await extensionMessage({ type: 'STATUS', id });
        if (!alive.current) return;
        if (result.status === 'done') { setStatus(t('입력이 완료됐어요. 네이버에서 사진과 배치를 확인하고 직접 발행해주세요.')); return; }
        if (result.status === 'failed') throw new Error(result.code);
        setStatus(result.status === 'login_required' ? t('열린 네이버 탭에서 직접 로그인해주세요. 로그인 후 자동 입력을 이어갑니다.') :
          result.status === 'inserting' ? t('제목·본문·사진을 입력하고 확인하는 중…') : t('네이버 편집기가 열리기를 기다리는 중…'));
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      if (alive.current) throw new Error('TIMEOUT');
    } catch (e) { if (alive.current) error(e); }
    finally { if (alive.current) setBusy(false); }
  }
  async function copyBody() {
    clearTimeout(copyTimer.current);
    setCopied(false);
    setCopying(true);
    const success = await copyText(bodyText);
    if (!alive.current) return;
    setCopying(false);
    setCopied(success);
    if (success) copyTimer.current = setTimeout(() => setCopied(false), 2000);
    setFallback(success ? '' : bodyText);
    setNeedsInstall(false);
    setStatus(success ? t('본문을 복사했어요. 문단과 줄바꿈을 유지한 텍스트만 복사돼요.') : t('복사하지 못했어요. 아래 내용을 선택해 직접 복사해주세요.'));
  }
  return <section className={styles.panel} aria-label={t('내보내기 및 복사')}>
    <div className={styles.exportActions}>
      <button type="button" className={styles.copy} onClick={autoExport} disabled={!usable || !article.blocks.length}>{t('블로그로 내보내기')}</button>
      <button type="button" className={`${styles.ghost} ${copied ? styles.copySuccess : ''}`} onClick={() => void copyBody()} disabled={!usable || !bodyText || copying}>
        {copied && <Icon name="check" size={16} />}
        {copied ? t('복사했어요') : t('본문 복사')}
      </button>
    </div>
    {status && <p className={styles.working} role="status" aria-live="polite">{status}</p>}
    {needsInstall && <button type="button" className={styles.guideButton} onClick={openExtensionGuide}>{t('확장 프로그램 설정 안내 보기')}</button>}
    {fallback && <textarea className={styles.exportInput} aria-label={t('직접 복사할 내용')} readOnly value={fallback} onFocus={e => e.target.select()} />}
  </section>;
}

/** 확장 프로그램 설정 안내(창, 안에 다운로드 버튼). 완성 화면 맨 아래 오른쪽에 둔다 */
export function ExtensionTools() {
  const [guideMissing, setGuideMissing] = useState(false);
  const guideDialog = useRef<HTMLDialogElement>(null);
  // 내보내기에서 [확장 프로그램 설정 안내 보기]를 누르면 이 창을 연다
  useEffect(() => {
    const open = () => guideDialog.current?.showModal();
    window.addEventListener(GUIDE_EVENT, open);
    return () => window.removeEventListener(GUIDE_EVENT, open);
  }, []);
  const guideUrl = `${import.meta.env.BASE_URL}images/naver-extension-guide.png`;
  return <>
    <div className={styles.extensionTools}>
      <button type="button" className={styles.guideButton} aria-haspopup="dialog" onClick={() => guideDialog.current?.showModal()}>{t('확장 프로그램 설정 안내')}</button>
    </div>
    <dialog ref={guideDialog} className={styles.guideDialog} aria-label={t('확장 프로그램 설정 안내')}>
      <div className={styles.guideHeader}>
        <h2>{t('확장 프로그램 설정 안내')}</h2>
        {/* 다운로드는 안내 창 안, [닫기] 왼쪽 */}
        <div className={styles.guideHeaderBtns}>
          <a className={styles.downloadButton} href={`${import.meta.env.BASE_URL}downloads/naver-export.zip`} download="naver-export.zip">{t('확장 프로그램 다운로드')}</a>
          <button type="button" className={styles.dialogClose} onClick={() => guideDialog.current?.close()} autoFocus aria-label={t('닫기')} title={t('닫기')}><Icon name="close" size={18} /></button>
        </div>
      </div>
      <div className={styles.guideContent}>
        {!guideMissing && <img className={styles.guideImage} src={guideUrl} alt={t('확장 프로그램 다운로드, 압축 해제, chrome://extensions 열기, 개발자 모드 켜기, 압축해제된 확장 프로그램 로드 순서로 설치하세요.')} onError={() => setGuideMissing(true)} />}
        <p className={styles.guideText}>{t('ZIP을 다운로드해 압축을 푼 뒤, Chrome의 확장 프로그램 관리(chrome://extensions)에서 개발자 모드를 켜고 압축해제된 확장 프로그램을 로드하세요. manifest.json이 있는 폴더를 선택하면 바로 연결돼요.')}</p>
      </div>
    </dialog>
  </>;
}
