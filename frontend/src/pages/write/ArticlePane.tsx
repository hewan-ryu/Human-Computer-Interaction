/** 왼쪽 칸: 글 미리보기 + 하단 바 (DESIGN.md 5-5, 시안 design/Write.dc.html) */
import { useEffect, useRef, useState } from 'react';
import { materialLevel, PROGRESS_STEPS, progressSteps, sentencePieces } from '../../api/convert';
import { isImageBlock, type BackendArticle, type Photo } from '../../api/types';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import { PhotoBlock, PhotoTray } from './Photos';
import styles from './Write.module.css';
import { t } from '../../i18n';

type Props = {
  article: BackendArticle;
  progress: number;
  suggestTopic: string | null;
  blogName: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  flashIds: string[];
  /** 방금 바뀐 문장 (문단 id → 문장) */
  freshMarks: Record<string, string[]>;
  /** [임시저장]: 누른 글만 내 글·이어 쓰기에 보인다. dirty = 저장한 뒤 바뀐 게 있다 */
  dirty: boolean;
  savedOnce: boolean;
  onSaveDraft: () => void;
  busy: boolean;
  /** 글 직접 고치기 (고친 문단은 Bloex가 바꾸지 않지만 화면에 표시는 안 한다) */
  onSetParagraph: (id: string, parts: string[]) => string[];
  onMergeParagraphs: (prevId: string, id: string, text: string) => void;
  onAddParagraph: (text: string) => string | null;
  onTitle: (title: string) => void;
  onDone: () => void;
  photos: Photo[];
  uploading: boolean;
  photoErrors: string[];
  onDismissPhotoErrors: () => void;
  onUploadPhotos: (files: File[]) => void;
  onInsertPhoto: (photoId: string, afterId: string | null) => void;
  onMoveBlock: (blockId: string, dir: -1 | 1) => void;
  /** 끌어 놓기: from번째 블록을 to 자리로 (to = 원래 배열에서 끼워 넣을 위치) */
  onMoveBlockTo: (from: number, to: number) => void;
  /** 끌어 놓기: 사진 칸의 사진을 글의 at 자리에 넣기 */
  onInsertPhotoAt: (photoId: string, at: number) => void;
  onRemovePhoto: (blockId: string, photoId: string) => void;
  onUnplacePhoto: (blockId: string, photoId: string) => void;
  onExcludePhoto: (photoId: string) => void;
  analyzing: boolean;
  placing: boolean;
  onPlaceAll: () => void;
  onSwapPhoto: (blockId: string, fromId: string, toId: string) => void;
};

const DRAG_TYPE = 'application/x-bloex-photo';

export function ArticlePane(p: Props) {
  const { article } = p;
  const blocks = article.blocks.filter((b) => isImageBlock(b) || b.text.trim());
  const empty = blocks.length === 0;
  const placedIds = new Set(article.blocks.flatMap((b) => b.image_ids ?? []));
  const selectedText = article.blocks.find((b) => b.id === p.selectedId && !isImageBlock(b));
  const material = materialLevel(blocks);
  const filled = progressSteps(p.progress);
  // 블로그처럼 쓰기: 문단마다 칸이 있지만 이어진 글처럼 보인다. 엔터 = 줄바꿈, 빈 줄(엔터 두 번) = 문단 나누기(저장할 때), 맨 앞 Backspace = 앞 문단에 붙이기, 위/아래 화살표로 오간다
  const hasBlocks = article.blocks.some((b) => isImageBlock(b) || !!b.id);
  const refs = useRef(new Map<string, HTMLTextAreaElement>());
  const focusAt = (id: string, pos: number | 'end') =>
    requestAnimationFrame(() => {
      const el = refs.current.get(id);
      if (!el) return;
      el.focus();
      const n = pos === 'end' ? el.value.length : pos;
      el.setSelectionRange(n, n);
    });
  // 사진 패널: 글 아래가 아니라 하단 바 위에 떠서, 글 어디를 보고 있어도 열고 닫을 수 있다
  const waiting = p.photos.filter((x) => !placedIds.has(x.id) && (x.status === 'active' || x.status === 'excluded'));
  const unplacedN = p.photos.filter((x) => !placedIds.has(x.id) && x.status === 'active').length;
  // 사진 버튼은 늘 보인다: 넣을 사진이 없어도 패널에서 바로 올릴 수 있게
  const showPhotoBtn = isOn('photoUpload');
  const fileInput = useRef<HTMLInputElement>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const lastUnplaced = useRef(unplacedN);
  useEffect(() => {
    // 새로 올린 사진이 생기거나 오류가 나면 저절로 연다
    if (unplacedN > lastUnplaced.current || p.photoErrors.length > 0) setPhotoOpen(true);
    lastUnplaced.current = unplacedN;
  }, [unplacedN, p.photoErrors.length]);
  useEffect(() => {
    if (!showPhotoBtn) setPhotoOpen(false);
  }, [showPhotoBtn]);
  const textIds = article.blocks.filter((b) => !isImageBlock(b) && b.id).map((b) => b.id);

  // 사진 끌어 놓기: 글 속 사진 블록을 다른 자리로, 사진 칸의 사진을 글 속 원하는 자리로.
  // 놓을 자리는 마우스가 올라간 블록의 위쪽 절반이면 그 앞, 아래쪽 절반이면 그 뒤.
  const drag = useRef<{ kind: 'block'; index: number } | { kind: 'photo'; id: string } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const startDrag = (e: React.DragEvent, d: NonNullable<typeof drag.current>) => {
    drag.current = d;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(DRAG_TYPE, d.kind === 'block' ? String(d.index) : d.id);
  };
  const endDrag = () => {
    drag.current = null;
    setDropAt(null);
  };
  const slotOf = (e: React.DragEvent): number | null => {
    const el = (e.target as Element).closest<HTMLElement>('[data-bi]');
    if (!el) return article.blocks.length;
    const i = Number(el.dataset.bi);
    const r = el.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? i : i + 1;
  };
  // 제자리(옮겨도 그대로인 자리)는 표시하지 않는다
  const noop = (at: number) => drag.current?.kind === 'block' && (at === drag.current.index || at === drag.current.index + 1);
  const onDragOver = (e: React.DragEvent) => {
    if (!drag.current || p.busy) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const at = slotOf(e);
    setDropAt(at === null || noop(at) ? null : at);
  };
  const onDrop = (e: React.DragEvent) => {
    const d = drag.current;
    if (!d) return;
    e.preventDefault();
    const at = slotOf(e);
    endDrag();
    if (at === null || p.busy) return;
    if (d.kind === 'block') p.onMoveBlockTo(d.index, at);
    else p.onInsertPhotoAt(d.id, at);
  };
  const dropClass = (i: number) =>
    dropAt === i ? styles.dropBefore : dropAt === article.blocks.length && i === article.blocks.length - 1 ? styles.dropAfter : undefined;

  return (
    <section aria-label={t('나의 글')} className={styles.left}>
      <div className={styles.paper}>
        <div className={styles.column}>
          <TitleField value={article.title} onSave={p.onTitle} />
          <div className={styles.byline}>
            <span className={styles.author}>
              {p.blogName} · {empty ? t('새 글') : t('작성 중')}
            </span>
          </div>

          {!hasBlocks ? (
            // 빈 글: 오른쪽에 이야기를 들려주거나, 여기에 바로 쓰기 시작해도 된다
            <textarea
              className={`${styles.paraEdit} ${styles.emptyEdit}`}
              rows={3}
              value=""
              readOnly={p.busy}
              aria-label={t('글 쓰기')}
              placeholder={`${t('오른쪽에 이야기를 들려주면')}\n${t('여기에 내 말투로 글이 써져요')}`}
              onChange={(e) => {
                const id = p.onAddParagraph(e.target.value);
                if (id) focusAt(id, 'end');
              }}
            />
          ) : (
            <div
              className={styles.blocks}
              onDragOver={onDragOver}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null);
              }}
              onDrop={onDrop}
            >
              {article.blocks.map((b, i) => {
                if (isImageBlock(b))
                  return isOn('photoUpload') ? (
                    <div key={b.id || `img-${i}`} data-bi={i} className={dropClass(i)}>
                    <PhotoBlock
                      block={b}
                      photos={p.photos}
                      onSwap={(from, to) => p.onSwapPhoto(b.id, from, to)}
                      first={i === 0}
                      last={i === article.blocks.length - 1}
                      flash={p.flashIds.includes(b.id)}
                      onMove={(dir) => p.onMoveBlock(b.id, dir)}
                      onRemove={(photoId) => p.onRemovePhoto(b.id, photoId)}
                      onUnplace={(photoId) => p.onUnplacePhoto(b.id, photoId)}
                      draggable={!p.busy}
                      dragging={drag.current?.kind === 'block' && drag.current.index === i && dropAt !== null}
                      onDragStart={(e) => startDrag(e, { kind: 'block', index: i })}
                      onDragEnd={endDrag}
                    />
                    </div>
                  ) : null;
                if (!b.id) return null;
                const k = textIds.indexOf(b.id);
                const prevBlock = article.blocks[i - 1];
                const mergeTarget = prevBlock && !isImageBlock(prevBlock) && prevBlock.id ? prevBlock : null;
                return (
                  <div key={b.id} data-bi={i} className={dropClass(i)}>
                  <Paragraph
                    text={b.text}
                    marks={p.freshMarks[b.id]}
                    editable={!p.busy}
                    inputRef={(el) => (el ? refs.current.set(b.id, el) : refs.current.delete(b.id))}
                    onFocus={() => p.onSelect(b.id)}
                    onSave={(text) => p.onSetParagraph(b.id, splitParagraphs(text))}
                    onMergeUp={
                      mergeTarget
                        ? (text) => {
                            const at = mergeTarget.text.length;
                            p.onMergeParagraphs(mergeTarget.id, b.id, text);
                            focusAt(mergeTarget.id, at);
                          }
                        : undefined
                    }
                    onUp={k > 0 ? () => focusAt(textIds[k - 1], 'end') : undefined}
                    onDown={k < textIds.length - 1 ? () => focusAt(textIds[k + 1], 0) : undefined}
                  />
                  </div>
                );
              })}
            </div>
          )}

        </div>
      </div>

      {showPhotoBtn && photoOpen && (
        <section className={styles.photoPanel} aria-label={t('사진')}>
          <div className={styles.photoPanelHead}>
            <b>{t('사진')}</b>
            <button type="button" className={styles.iconBtn} aria-label={t('사진 패널 닫기')} onClick={() => setPhotoOpen(false)}>
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className={styles.photoPanelBody}>
            <PhotoTray
              photos={p.photos}
              placedIds={placedIds}
              insertHint={selectedText ? t('누르면 고른 문단 아래에 넣어요') : t('누르면 글 끝에 넣어요')}
              uploading={p.uploading}
              analyzing={p.analyzing}
              placing={p.placing}
              onPlaceAll={p.onPlaceAll}
              errors={p.photoErrors}
              onDismissErrors={p.onDismissPhotoErrors}
              onUpload={p.onUploadPhotos}
              onPickFiles={() => fileInput.current?.click()}
              onInsert={(id) => p.onInsertPhoto(id, selectedText ? selectedText.id : null)}
              onExclude={p.onExcludePhoto}
              onDragPhoto={(e, id) => startDrag(e, { kind: 'photo', id })}
              onDragEnd={endDrag}
            />
            {waiting.length === 0 && !p.analyzing && p.photoErrors.length === 0 && (
              <p className={styles.trayLabel}>
                {p.uploading ? t('사진 올리는 중…') : p.photos.length > 0 ? t('올린 사진은 모두 글에 들어가 있어요') : t('아직 올린 사진이 없어요')}
              </p>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length > 0) p.onUploadPhotos(files);
                e.target.value = '';
              }}
            />
          </div>
        </section>
      )}

      <div className={styles.footer}>
        {showPhotoBtn && (
          <button
            type="button"
            className={photoOpen ? styles.photoToggleOn : styles.photoToggle}
            aria-expanded={photoOpen}
            aria-label={photoOpen ? t('사진 패널 닫기') : t('사진 패널 열기')}
            title={photoOpen ? t('사진 패널 닫기') : t('사진 넣기')}
            onClick={() => setPhotoOpen((o) => !o)}
          >
            <Icon name="image" size={17} strokeWidth={1.9} />
            {unplacedN > 0 && <span className={styles.photoBadge}>{unplacedN}</span>}
          </button>
        )}
        <button
          type="button"
          className={styles.saveBtn}
          disabled={empty || !p.dirty}
          onClick={p.onSaveDraft}
          title={empty ? t('글이 생기면 임시저장할 수 있어요') : undefined}
        >
          <Icon name={p.dirty || empty ? 'save' : 'check'} size={15} strokeWidth={2} />
          {!empty && !p.dirty ? t('임시저장됨') : t('임시저장')}
        </button>
        {!empty && p.dirty && p.savedOnce && <span className={styles.saved}>{t('저장 안 한 변경이 있어요')}</span>}
        <span className={styles.footerSpace} />
        {isOn('materialMeter') && (
          <div className={styles.meterWrap}>
            <span
              className={styles.meter}
              title={t('분량, 들어가야 할 내용, 나만의 이야기로 어림해요')}
              role="meter"
              aria-label={t('글 완성도')}
              aria-valuemin={0}
              aria-valuemax={PROGRESS_STEPS}
              aria-valuenow={filled}
            >
              {t('글 완성도')}
              <span aria-hidden="true" className={styles.meterBar}>
                {Array.from({ length: PROGRESS_STEPS }, (_, i) => (
                  <span key={i} className={i < filled ? styles.meterOn : undefined} />
                ))}
              </span>
            </span>
            {p.suggestTopic && (
              <span className={styles.meterSuggest}>
                {t('‘{item}’, 이 내용을 작성해보시는 건 어떤가요?', { item: p.suggestTopic })}
              </span>
            )}
          </div>
        )}
        <button
          type="button"
          className={styles.doneBtn}
          disabled={material === 'none' || material === 'low' || p.busy}
          title={material === 'none' || material === 'low' ? t('글이 조금 더 생기면 누를 수 있어요') : undefined}
          onClick={p.onDone}
        >
          {t('작성 완료')}
        </button>
      </div>
    </section>
  );
}

/** 빈 줄(엔터 두 번)을 문단 경계로 보고 나눈다. 앞뒤 빈 줄은 버린다. 다 비면 [] = 문단 빼기. */
function splitParagraphs(text: string): string[] {
  return text
    .split(/\n[ \t]*\n+/)
    .map((x) => x.replace(/^\n+|\s+$/g, ''))
    .filter((x) => x.trim());
}

type ParagraphProps = {
  text: string;
  marks?: string[];
  editable: boolean;
  inputRef: (el: HTMLTextAreaElement | null) => void;
  onFocus: () => void;
  onSave: (text: string) => void;
  onMergeUp?: (text: string) => void;
  onUp?: () => void;
  onDown?: () => void;
};

/**
 * 문단 하나. 테두리·배경 없이 글처럼 보이고, 누르면 그 자리에 커서가 생겨 바로 고친다.
 * 다른 곳을 누르면 저장, Esc는 취소. 엔터는 같은 문단 안 줄바꿈이고,
 * 빈 줄(엔터 두 번)로 띄운 곳은 저장할 때 문단을 나눈다.
 * Bloex가 글을 반영하는 중(editable=false)에는 고칠 수 없다 (그사이 글이 바뀌므로).
 */
function Paragraph(p: ParagraphProps) {
  const [draft, setDraft] = useState(p.text);
  const [editing, setEditing] = useState(false);
  const skipSave = useRef(false); // 앞 문단에 붙이기로 이미 저장했으면 blur 때 다시 저장하지 않는다
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const value = editing ? draft : p.text;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <div className={styles.paraWrap}>
      {p.marks && p.marks.length > 0 && <Highlights text={value} marks={p.marks} />}
    <textarea
      ref={(el) => {
        ref.current = el;
        p.inputRef(el);
      }}
      rows={1}
      className={styles.paraEdit}
      value={value}
      readOnly={!p.editable}
      aria-label={t('문단')}
      onFocus={() => {
        if (!p.editable) return;
        skipSave.current = false;
        setDraft(p.text);
        setEditing(true);
        p.onFocus();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (!editing || e.nativeEvent.isComposing) return;
        const el = e.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const collapsed = start === end;
        if (e.key === 'Backspace' && collapsed && start === 0 && p.onMergeUp) {
          e.preventDefault();
          skipSave.current = true;
          p.onMergeUp(draft);
        } else if ((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && collapsed && start === 0 && p.onUp) {
          e.preventDefault();
          p.onUp();
        } else if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && collapsed && start === draft.length && p.onDown) {
          e.preventDefault();
          p.onDown();
        } else if (e.key === 'Escape') {
          skipSave.current = true;
          el.blur();
        }
      }}
      onBlur={() => {
        if (!editing) return;
        setEditing(false);
        if (!skipSave.current) p.onSave(draft);
        skipSave.current = false;
      }}
    />
    </div>
  );
}

/**
 * 방금 바뀐 문장 칠하기: 글자 칸 뒤에 같은 글을 투명하게 깔고, 바뀐 문장 자리만 배경을 칠한다.
 * 사용자가 그 문장을 고치면 글이 달라져 칠이 저절로 사라진다.
 */
function Highlights({ text, marks }: { text: string; marks: string[] }) {
  const want = new Set(marks);
  return (
    <div aria-hidden="true" className={styles.paraMarks}>
      {sentencePieces(text).map((piece, i) => {
        const core = piece.trim();
        if (!core || !want.has(core)) return <span key={i}>{piece}</span>;
        const lead = piece.slice(0, piece.indexOf(core));
        const tail = piece.slice(lead.length + core.length);
        return (
          <span key={i}>
            {lead}
            <mark className={styles.mark}>{core}</mark>
            {tail}
          </span>
        );
      })}
      {'\u200b'}
    </div>
  );
}

/** 제목: 바로 고칠 수 있는 칸. 엔터나 다른 곳을 누르면 저장한다. 비어 있으면 흐린 '제목'만 보인다. */
function TitleField({ value, onSave }: { value: string; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  // 고치는 중이 아니면 Bloex가 지은 제목을 따라간다
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);
  // 제목이 길면 줄이 늘어난다
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);
  return (
    <h1 className={styles.titleWrap}>
      <textarea
        ref={ref}
        rows={1}
        className={styles.title}
        value={draft}
        placeholder={t('제목')}
        aria-label={t('제목')}
        title={t('눌러서 제목을 고칠 수 있어요')}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value.replace(/\n/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.blur();
          }
          if (e.key === 'Escape') {
            setDraft(value);
            setEditing(false);
            requestAnimationFrame(() => ref.current?.blur());
          }
        }}
        onBlur={() => {
          setEditing(false);
          onSave(draft);
        }}
      />
    </h1>
  );
}
