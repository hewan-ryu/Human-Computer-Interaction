/**
 * 음성으로 받아쓰기. 브라우저 내장 음성 인식(Web Speech API)을 쓴다 (Chrome, Edge, Safari).
 * 말하는 동안 들은 말을 입력칸 끝에 바로 붙이고, 다시 누르면 멈춘다. 지원하지 않는 브라우저에선 supported=false.
 * AI 대화와 글은 한국어라 인식 언어는 언제나 ko-KR.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEvent = { results: ArrayLike<RecognitionResult> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionCtor = new () => Recognition;

function getCtor(): RecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export type DictationError = 'denied' | 'no-speech' | 'failed';

export function useDictation(value: string, onChange: (v: string) => void) {
  const supported = !!getCtor();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<DictationError | null>(null);
  const rec = useRef<Recognition | null>(null);
  // 결과 콜백이 최신 값을 쓰도록
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  const stop = useCallback(() => rec.current?.stop(), []);
  /** 남은 결과 없이 바로 끈다 (보낸 뒤 입력칸이 다시 채워지지 않게) */
  const cancel = useCallback(() => {
    rec.current?.abort();
    rec.current = null;
  }, []);

  const start = useCallback(() => {
    const Ctor = getCtor();
    if (!Ctor || rec.current) return;
    const r = new Ctor();
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;

    // 말하기 시작한 때의 글 뒤에 이어 붙인다
    const before = latest.current.value;
    const base = before && !/\s$/.test(before) ? `${before} ` : before;

    r.onresult = (e) => {
      if (rec.current !== r) return; // 이미 취소함
      let heard = '';
      for (let i = 0; i < e.results.length; i++) heard += e.results[i][0].transcript;
      latest.current.onChange(base + heard.trimStart());
    };
    r.onerror = (e) => {
      if (e.error === 'aborted') return;
      setError(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'denied' : e.error === 'no-speech' ? 'no-speech' : 'failed');
    };
    r.onend = () => {
      if (rec.current === r) rec.current = null;
      setListening(false);
    };

    setError(null);
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      rec.current = null;
      setError('failed');
    }
  }, []);

  const toggle = useCallback(() => (rec.current ? stop() : start()), [start, stop]);

  // 화면을 떠나면 끈다
  useEffect(() => () => rec.current?.abort(), []);

  return { supported, listening, error, start, stop, cancel, toggle };
}
