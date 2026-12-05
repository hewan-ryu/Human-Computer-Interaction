/**
 * 시작 화면 (/login): 블로그 ID + 비밀번호 4자리로 들어가거나, ID 없이 기본 문체를 고른다.
 * 한 화면에서 단계별로 칸이 열린다: 아이디 → (등록된 ID) 비밀번호 / (처음 쓰는 ID) 비밀번호 정하기.
 * 모양은 DESIGN.md 5-1: 사이드바 없이, 홈 첫 화면과 같은 세이지 번짐, 알약 입력칸. 로고는 늘 같은 자리.
 */
import { t, useLang } from '../../i18n';
import { BloexWordmark } from '../../components/BloexLogo';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { DefaultProfileSelector } from './DefaultProfileSelector';
import { checkBlogId, getEntry, isEasyPin, loginBlog, registerBlog, retryEntry, startEntry } from './service';
import ui from '../../components/ui.module.css';
import styles from './Entry.module.css';

export function EntryPage() {
  const { user, entry, ready, accept, updateEntry, logout, restoreError, restore } = useAuth();
  const [blogId, setBlogId] = useState('');
  // 단계: 아이디만 → 등록된 ID(비밀번호) / 처음 쓰는 ID(비밀번호 정하기)
  const [step, setStep] = useState<'id' | 'login' | 'register'>('id');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [pinError, setPinError] = useState('');
  const [lockedUntil, setLockedUntil] = useState(0); // ms. 지나면 다시 입력할 수 있다
  const pinRef = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [poll, setPoll] = useState(0);
  const guard = useRef(false);
  const request = useRef<{ id: string; blog: string | null } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (confirm) dialog.current?.showModal(); else dialog.current?.close(); }, [confirm]);
  useEffect(() => {
    if (!user || entry?.status !== 'building') return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const result = await getEntry();
        if (!disposed) { updateEntry(result.entry); if (result.entry.status === 'building') timer = setTimeout(check, 1500); }
      } catch (e) { if (!disposed) setError(e instanceof Error ? e.message : t('진행 상태를 확인하지 못했어요.')); }
    };
    void check();
    return () => { disposed = true; clearTimeout(timer); };
  }, [user, entry?.status, updateEntry, poll]);

  const start = async (blog: string | null) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError(''); setConfirm(false);
    if (!request.current || request.current.blog !== blog) request.current = { id: crypto.randomUUID(), blog };
    try { accept(await startEntry(blog, request.current.id)); }
    catch (e) { setError(e instanceof Error ? e.message : t('시작하지 못했어요. 다시 시도해 주세요.')); }
    finally { guard.current = false; setBusy(false); }
  };
  const retry = async () => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError('');
    try { updateEntry((await retryEntry()).entry); setPoll(p => p + 1); }
    catch (e) { setError(e instanceof Error ? e.message : t('다시 시도하지 못했어요.')); }
    finally { guard.current = false; setBusy(false); }
  };
  const reset = async () => {
    await logout().catch(() => {}); request.current = null; setError('');
    setStep('id'); setPin(''); setPin2(''); setPinError('');
  };

  // 단계가 바뀌면 새 칸에 포커스
  useEffect(() => { if (step !== 'id') pinRef.current?.focus(); }, [step]);
  // 잠금이 풀리면 다시 입력할 수 있게
  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setTimeout(() => { setLockedUntil(0); setPinError(''); }, Math.max(0, lockedUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [lockedUntil]);

  const locked = lockedUntil > Date.now();
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4);
  /** 아이디를 고치기 시작하면 비밀번호 칸·오류를 접고 [다음] 단계로 */
  const editId = (v: string) => {
    setBlogId(v); setError('');
    if (step !== 'id') { setStep('id'); setPin(''); setPin2(''); setPinError(''); setLockedUntil(0); }
  };
  const changePin = (v: string) => {
    const next = digits(v); setPin(next);
    // 쉬운 번호는 미리 알려 주지 않고, 정할 때 4자리를 다 넣었을 때만 오류로 보여 준다
    setPinError(step === 'register' && next.length === 4 && isEasyPin(next) ? t('0000, 1234 같은 쉬운 번호는 쓸 수 없어요.') : '');
  };
  const changePin2 = (v: string) => { setPin2(digits(v)); if (pinError === t('비밀번호가 서로 달라요.')) setPinError(''); };

  const canSubmit = !busy && !locked && (
    step === 'id' ? !!blogId.trim()
      : step === 'login' ? pin.length === 4
        : pin.length === 4 && pin2.length === 4 && !isEasyPin(pin));

  const run = async (job: () => Promise<void>) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError('');
    try { await job(); }
    finally { guard.current = false; setBusy(false); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const id = blogId.trim().toLowerCase();
    if (step === 'id') {
      if (!/^[a-z0-9][a-z0-9_-]{1,49}$/i.test(id)) {
        setError(t('존재하지 않는 블로그 ID입니다. 블로그 ID를 확인한 후 다시 입력해 주세요.')); return;
      }
      void run(async () => {
        try { setStep((await checkBlogId(id)).registered ? 'login' : 'register'); }
        catch (err) { setError(err instanceof Error ? err.message : t('블로그 ID를 확인하지 못했어요. 다시 시도해 주세요.')); }
      });
      return;
    }
    if (step === 'register') {
      if (pin !== pin2) { setPinError(t('비밀번호가 서로 달라요.')); return; }
      if (!request.current || request.current.blog !== id) request.current = { id: crypto.randomUUID(), blog: id };
      const rid = request.current.id;
      void run(async () => {
        try { accept(await registerBlog(id, pin, rid)); }
        catch (err) {
          if (err instanceof ApiError && err.status === 409) { setStep('login'); setPin(''); setPin2(''); }
          if (err instanceof ApiError && err.status === 400) setPinError(err.message);
          else setError(err instanceof Error ? err.message : t('시작하지 못했어요. 다시 시도해 주세요.'));
        }
      });
      return;
    }
    void run(async () => {
      try { accept(await loginBlog(id, pin)); }
      catch (err) {
        setPin('');
        if (err instanceof ApiError && err.status === 401) {
          setPinError(t('비밀번호가 맞지 않아요. {n}번 더 틀리면 10분 동안 잠겨요.', { n: String(err.detail?.remaining ?? '') }));
          pinRef.current?.focus();
        } else if (err instanceof ApiError && err.status === 423) {
          setLockedUntil(Number(err.detail?.locked_until ?? 0) * 1000 || Date.now() + 600_000);
          setPinError(t('여러 번 틀려서 10분 뒤에 다시 시도할 수 있어요.'));
        } else if (err instanceof ApiError && err.status === 404) {
          setStep('register');
        } else setError(err instanceof Error ? err.message : t('들어가지 못했어요. 다시 시도해 주세요.'));
      }
    });
  };
  if (!ready) return <main className={styles.page}><p role="status" className={styles.status}>{t('불러오는 중…')}</p></main>;
  if (restoreError) return (
    <main className={styles.page}>
      <Backdrop />
      <div className={styles.card}>
        <p role="alert" className={styles.error}>{restoreError}</p>
        <button type="button" className={`${ui.btnDark} ${ui.btnBig}`} onClick={() => void restore()}>{t('세션 다시 불러오기')}</button>
      </div>
    </main>
  );
  if (entry?.status === 'ready') return <Navigate to="/" replace />;
  const choosing = entry?.status === 'default' || entry?.status === 'insufficient';
  return <main className={styles.page}>
    <Backdrop />
    <LangSwitch />
    <div className={choosing ? styles.cardWide : styles.card}>
      <p className={styles.logo}><BloexWordmark /></p>
      <h1 className={styles.sub}>{t('내 경험을, 내 말투로')}</h1>
      {/* 기본 문체 고르기 화면에서는 블로그 분석 안내를 숨긴다 (분석은 로딩 중에 안내함) */}
      {!choosing && <p className={styles.lead}>{t('네이버 블로그의 공개 글로 문체를 준비해요.')}</p>}
      {entry?.status === 'building' ? <section aria-live="polite" aria-busy="true" className={styles.state}>
        <span className={ui.spinner} aria-hidden="true" />
        <h2>{t('블로그 글을 읽고 문체를 분석하고 있어요')}</h2><p>{t('완료되면 자동으로 시작합니다. 잠시 기다려 주세요.')}</p>
        {error && <button type="button" className={ui.btnSoft} onClick={() => { setError(''); setPoll(p => p + 1); }}>{t('진행 상태 다시 확인')}</button>}
      </section> : choosing ? <>
        {entry.status === 'insufficient' && <p role="status" className={styles.notice}>{t('문체를 분석할 수 있는 블로그 글이 부족합니다.')}<br />{t('원하는 기본 문체 프로필을 선택해 주세요.')}</p>}
        <DefaultProfileSelector onComplete={updateEntry} heading={entry.status !== 'insufficient'} />
        <button type="button" className={`${ui.btnText} ${styles.back}`} disabled={busy} onClick={() => void reset()}>{t('블로그 ID 입력하기')}</button>
      </> : user && entry?.status !== 'legacy' ? <section className={styles.state}>
        <p role="alert" className={styles.error}>{entry?.message || t('문체를 준비하지 못했어요. 다시 시도해 주세요.')}</p>
        {entry?.status !== 'invalid' && <button type="button" className={`${ui.btnDark} ${ui.btnBig} ${styles.wide}`} disabled={busy} onClick={() => void retry()}>{t('다시 시도')}</button>}
        <button type="button" className={`${ui.btnSoft} ${ui.btnBig} ${styles.wide}`} disabled={busy} onClick={() => void reset()}>{t('블로그 ID 다시 입력하기')}</button>
      </section> : <form onSubmit={submit} className={styles.form} noValidate>
        <label htmlFor="blog-id" className="sr-only">{t('네이버 블로그 ID')}</label>
        <div className={styles.blog}>
          <span aria-hidden="true">blog.naver.com/</span>
          <input id="blog-id" autoComplete="username" maxLength={50} placeholder={t('블로그 ID를 입력해 주세요')}
            value={blogId} onChange={e => editId(e.target.value)} disabled={busy} />
        </div>
        {step === 'register' && <p className={styles.pinLead}>{t('비밀번호 숫자 4자리를 정해 주세요.')}</p>}
        {step !== 'id' && <>
          <label htmlFor="pin" className="sr-only">{t('비밀번호 4자리')}</label>
          <input id="pin" ref={pinRef} type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4}
            autoComplete={step === 'register' ? 'new-password' : 'current-password'}
            className={pinError ? `${styles.pin} ${styles.pinBad}` : styles.pin}
            placeholder={t('비밀번호 4자리')} value={pin} onChange={e => changePin(e.target.value)}
            disabled={busy || locked} aria-invalid={!!pinError} aria-describedby={pinError ? 'pin-error' : undefined} />
        </>}
        {step === 'register' && <>
          <label htmlFor="pin2" className="sr-only">{t('비밀번호 한 번 더 입력')}</label>
          <input id="pin2" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="new-password"
            className={pinError === t('비밀번호가 서로 달라요.') ? `${styles.pin} ${styles.pinBad}` : styles.pin}
            placeholder={t('한 번 더 입력')} value={pin2} onChange={e => changePin2(e.target.value)} disabled={busy} />
        </>}
        {pinError && <p id="pin-error" role="alert" className={styles.pinError}>{pinError}</p>}
        <button className={`${ui.btnDark} ${ui.btnBig} ${styles.wide}`} disabled={!canSubmit} type="submit">
          {busy ? t('확인하는 중…') : step === 'id' ? t('다음') : step === 'login' ? t('들어가기') : t('시작하기')}
        </button>
        {step === 'id' && <>
          <button className={`${ui.btnSoft} ${ui.btnBig} ${styles.wide}`} disabled={busy} type="button" onClick={() => setConfirm(true)}>{t('ID 없이 진행하기')}</button>
          <p className={styles.note}>{t('블로그 ID는 문체를 찾는 데만 사용해요.')}<br />{t('비밀번호 4자리를 정해 두면 다음에도 이어서 쓸 수 있어요.')}</p>
        </>}
      </form>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
    <dialog ref={dialog} className={styles.dialog} onCancel={() => setConfirm(false)} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{t('ID 없이 진행할까요?')}</h2>
      <p>{t('블로그 ID를 입력하지 않으시면 자신만의 말투로 글 작성하기가 어렵습니다. 그대로 진행하시겠습니까?')}</p>
      <div className={styles.dialogBtns}>
        <button type="button" className={ui.btnSoft} onClick={() => setConfirm(false)}>{t('블로그 ID 입력하기')}</button>
        <button type="button" className={ui.btnDark} disabled={busy} onClick={() => void start(null)}>{t('그대로 진행하기')}</button>
      </div>
    </dialog>
  </main>;
}

/** 홈 첫 화면과 같은 세이지 번짐 (움직이지 않음) */
function Backdrop() {
  return <>
    <div aria-hidden="true" className={styles.blobA} />
    <div aria-hidden="true" className={styles.blobB} />
  </>;
}

function LangSwitch() {
  const [lang, setLang] = useLang();
  return <div className={styles.lang}>
    <button type="button" className={lang === 'ko' ? styles.langOn : undefined} onClick={() => setLang('ko')}>한국어</button>
    <i>|</i>
    <button type="button" className={lang === 'en' ? styles.langOn : undefined} onClick={() => setLang('en')}>English</button>
  </div>;
}
