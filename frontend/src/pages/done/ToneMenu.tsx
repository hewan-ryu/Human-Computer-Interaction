/**
 * 완성 글 [말투 ▾]: 블로그 주소 줄 오른쪽 작은 버튼. 서비스의 기본 문체 3개 중 하나의 말투로 바꿔 본다.
 * - 자기 블로그 문체가 있는 사람: 원래 말투 + 기본 문체 3개
 * - 기본 문체를 쓰는 사람: 기본 문체 3개만, 처음에는 지금 쓰는 문체에 체크.
 *   글을 그 문체로 썼으니, 다른 말투로 바꿨다가 그 문체를 다시 고르면 원래 글로 돌아간다.
 * 고르면 서버(PUT /api/sessions/{id}/tone)가 바꾼 본문을 돌려주고, 왼쪽 글이 그 본문으로 바뀐다. 원문은 그대로 남는다.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { getToneOptions, setTone } from '../../api/sessions';
import type { SessionState } from '../../api/types';
import { Icon } from '../../components/Icon';
import ui from '../../components/ui.module.css';
import styles from './Done.module.css';
import { t } from '../../i18n';

type Option = { id: string; label: string };

export function ToneMenu({ sessionId, state, onState, onBusy }: {
  sessionId: string;
  state: SessionState;
  onState: (s: SessionState) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mine, setMine] = useState<string | null>(null);   // 지금 쓰는 기본 문체 id (자기 블로그 문체면 null)
  const [presets, setPresets] = useState<Option[]>([]);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const options: Option[] = mine ? presets : [{ id: '', label: t('원래 말투') }, ...presets];
  const selected = state.tone?.selected ?? '';
  const checked = selected || mine || '';

  useEffect(() => {
    let alive = true;
    getToneOptions()
      .then((r) => {
        if (!alive) return;
        setMine(r.current);
        setPresets(r.options.map((o) => ({ id: o.id, label: o.name })));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const items = () => Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
  const close = () => { setOpen(false); trigger.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    (items().find((el) => el.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus();
    const onDown = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return e.preventDefault(), close();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const xs = items();
    const i = xs.indexOf(document.activeElement as HTMLButtonElement);
    xs[(i + (e.key === 'ArrowDown' ? 1 : -1) + xs.length) % xs.length]?.focus();
  };

  const choose = async (id: string) => {
    close();
    const tone = id === mine ? '' : id;   // 자기가 쓰는 문체 = 원래 글
    if (tone === selected) return;
    setBusy(true); onBusy(true); setError('');
    try {
      onState((await setTone(sessionId, tone)).state);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('말투를 바꾸지 못했어요.'));
    } finally {
      setBusy(false); onBusy(false);
    }
  };

  return (
    <div ref={wrap} className={styles.toneWrap} onKeyDown={onKey}>
      {error && <span className={styles.toneError} role="alert">{error}</span>}
      <button
        ref={trigger}
        type="button"
        className={styles.toneBtn}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={busy}
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
      >
        {busy && <span className={ui.spinner} aria-hidden="true" />}
        {t('말투')}
        {!busy && <Icon name="chevron" size={16} />}
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={t('말투')} className={styles.toneMenu}>
          {options.map((x) => (
            <button key={x.id || 'original'} type="button" role="menuitemradio" aria-checked={x.id === checked}
              className={styles.toneItem} onClick={() => void choose(x.id)}>
              {x.label}
              {x.id === checked && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
