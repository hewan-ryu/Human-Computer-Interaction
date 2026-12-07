/** 대화창 입력 영역 (DESIGN.md 5-5 "입력 영역"): (멈췄을 때) 칩 줄 → 입력칸 + [사진] [마이크] [보내기]. 문단 인용은 없앴다. */
import { useRef } from 'react';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import { useDictation } from '../../lib/useDictation';
import styles from './Write.module.css';
import { t } from '../../i18n';

type Props = {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  paused: boolean;
  /** 첫 답을 보내기 전, 시작 방법별 안내 문구 */
  startPlaceholder?: string;
  /** [카메라] 사진 올리기 */
  onPickPhotos?: (files: File[]) => void;
  uploading?: boolean;
};

export function Composer(p: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const disabled = p.paused && !isOn('pauseRequests');
  const voice = useDictation(p.value, p.onChange);
  const send = () => {
    voice.cancel(); // 보낸 뒤 들은 말이 입력칸을 다시 채우지 않게
    p.onSend();
  };
  const placeholder = disabled
    ? t('질문을 멈춘 동안 부탁하기는 아직 준비 중이에요. [질문 다시 받기]를 눌러 이어서 써 주세요')
    : p.paused
      ? t('고치고 싶은 걸 말해 주세요')
      : (p.startPlaceholder ?? t('답하거나 부탁해도 돼요'));

  return (
    <div className={styles.composer}>
      {p.paused ? (
        <div className={styles.chips}>
          <Feature name="titleSuggest">
            <button type="button" className={styles.chip} onClick={() => p.onChange(t('제목 추천해 줘'))}>
              {t('제목 추천')}
            </button>
          </Feature>
          {['전체 다듬기', '빠진 얘기 있어?'].map((c) => (
            <Feature key={c} name="pauseRequests">
              <button type="button" className={styles.chip} onClick={() => p.onChange(c)}>
                {t(c)}
              </button>
            </Feature>
          ))}
        </div>
      ) : null}

      <div className={styles.inputBox}>
        <label htmlFor="answer" className="sr-only">
          {t('Bloex에게 답하기')}
        </label>
        <textarea
          id="answer"
          rows={3}
          className={styles.textarea}
          placeholder={placeholder}
          value={p.value}
          disabled={disabled}
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!p.busy && p.value.trim()) send();
            }
          }}
        />
        <Feature name="photoUpload">
          <button
            type="button"
            className={styles.camera}
            aria-label={t('사진 올리기')}
            title={p.uploading ? t('올리는 중…') : t('사진 올리기')}
            disabled={p.uploading}
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="camera" size={18} strokeWidth={1.8} />
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              p.onPickPhotos?.(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </Feature>
        {isOn('voiceInput') && voice.supported ? (
          <button
            type="button"
            className={voice.listening ? styles.micOn : styles.mic}
            aria-label={voice.listening ? t('받아쓰기 멈추기') : t('말로 입력하기')}
            aria-pressed={voice.listening}
            title={voice.listening ? t('받아쓰기 멈추기') : t('말로 입력하기')}
            disabled={disabled}
            onClick={voice.toggle}
          >
            <Icon name="mic" size={18} strokeWidth={1.8} />
          </button>
        ) : null}
        <button type="button" className={styles.send} aria-label={t('보내기')} title={t('보내기')} disabled={p.busy || disabled || !p.value.trim()} onClick={send}>
          <Icon name="send" size={18} />
        </button>
      </div>
      {voice.listening ? (
        <p className={styles.voiceNote} aria-live="polite">
          {t('듣고 있어요… 다 말하면 마이크를 다시 눌러 주세요')}
        </p>
      ) : voice.error ? (
        <p className={styles.voiceNoteError} role="alert">
          {voice.error === 'denied'
            ? t('마이크 사용이 막혀 있어요. 브라우저 주소창의 권한 설정에서 마이크를 허용해 주세요')
            : voice.error === 'no-speech'
              ? t('말소리가 들리지 않았어요. 다시 눌러 말해 주세요')
              : t('음성 인식을 하지 못했어요. 잠시 뒤 다시 해 주세요')}
        </p>
      ) : null}
    </div>
  );
}
