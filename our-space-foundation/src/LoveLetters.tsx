import { useEffect, useMemo, useState } from 'react'
import {
  CalendarDays, Check, Clock3, Heart, LockKeyhole,
  Mail, MailOpen, Plus, Send, Sparkles, X
} from 'lucide-react'
import { supabase } from './supabase'
import './letters.css'

export type LetterCategory =
  | 'miss_me'
  | 'sad'
  | 'happy'
  | 'motivation'
  | 'cant_sleep'
  | 'just_because'

export type LetterEnvelope = {
  id: string
  space_id: string
  sender_id: string
  recipient_id: string | null
  sender_name: string
  category: LetterCategory
  title: string
  unlock_at: string | null
  read_at: string | null
  created_at: string
}

type OpenedLetter = LetterEnvelope & {
  body: string
}

export type LettersSpaceInfo = {
  id: string
  name: string
  currentDisplayName: string | null
  otherUserId: string | null
  otherDisplayName: string | null
}

type FilterTab = 'all' | 'received' | 'unread' | 'sent' | 'locked'

const LETTER_CATEGORIES: {
  id: LetterCategory
  label: string
  subtitle: string
  tone: string
}[] = [
  { id: 'miss_me', label: 'Open when you miss me', subtitle: 'Намайг санах үедээ нээгээрэй', tone: 'rose' },
  { id: 'sad', label: "Open when you're sad", subtitle: 'Гунигласан үедээ нээгээрэй', tone: 'plum' },
  { id: 'happy', label: "Open when you're happy", subtitle: 'Баяртай үедээ нээгээрэй', tone: 'peach' },
  { id: 'motivation', label: 'Open when you need motivation', subtitle: 'Урам зориг хэрэгтэй үедээ', tone: 'amber' },
  { id: 'cant_sleep', label: "Open when you can't sleep", subtitle: 'Нойр хүрэхгүй шөнө нээгээрэй', tone: 'dusk' },
  { id: 'just_because', label: 'Just because I love you', subtitle: 'Зүгээр л чамд хайртай учраас', tone: 'blush' },
]

function isLetterCategory(value: unknown): value is LetterCategory {
  return LETTER_CATEGORIES.some(item => item.id === value)
}

function isLetterEnvelope(value: unknown): value is LetterEnvelope {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string'
    && typeof row.space_id === 'string'
    && typeof row.sender_id === 'string'
    && (row.recipient_id === null || typeof row.recipient_id === 'string')
    && typeof row.sender_name === 'string'
    && isLetterCategory(row.category)
    && typeof row.title === 'string'
    && (row.unlock_at === null || typeof row.unlock_at === 'string')
    && (row.read_at === null || typeof row.read_at === 'string')
    && typeof row.created_at === 'string'
}

function mergeLetters(existing: LetterEnvelope[], incoming: LetterEnvelope[]) {
  const map = new Map(existing.map(letter => [letter.id, letter]))
  incoming.forEach(letter => map.set(letter.id, letter))
  return [...map.values()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

function getCategoryMeta(category: LetterCategory) {
  return LETTER_CATEGORIES.find(item => item.id === category) ?? LETTER_CATEGORIES[0]
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('mn-MN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('mn-MN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getLocalDateInputValue(offsetDays = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function getDaysUntil(unlockAt: string, nowMs: number) {
  const diff = new Date(unlockAt).getTime() - nowMs
  if (diff <= 0) return 0
  return Math.ceil(diff / (1000 * 60 * 60 * 24))
}

export function LoveLetters({
  userId,
  activeSection,
  spaceInfo,
  spaceLoading,
  spaceError,
  setSection,
}: {
  userId: string
  activeSection: 'notes' | 'letters'
  spaceInfo: LettersSpaceInfo | null
  spaceLoading: boolean
  spaceError: string
  setSection: (s: 'home') => void
}) {
  const [letters, setLetters] = useState<LetterEnvelope[]>([])
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState<FilterTab>('all')
  const [nowMs, setNowMs] = useState(() => Date.now())

  // Compose form state
  const [composerOpen, setComposerOpen] = useState(false)
  const [category, setCategory] = useState<LetterCategory>(
    activeSection === 'notes' ? 'just_because' : 'miss_me'
  )
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [lockEnabled, setLockEnabled] = useState(false)
  const [unlockDate, setUnlockDate] = useState('')
  const [sending, setSending] = useState(false)
  const [formError, setFormError] = useState('')

  // Reader modal & animation state
  const [openingEnvelope, setOpeningEnvelope] = useState<LetterEnvelope | null>(null)
  const [openedLetter, setOpenedLetter] = useState<OpenedLetter | null>(null)
  const [openingLoading, setOpeningLoading] = useState(false)
  const [openError, setOpenError] = useState('')
  const [shakingId, setShakingId] = useState<string | null>(null)

  const spaceId = spaceInfo?.id
  const currentName = spaceInfo?.currentDisplayName || 'Таны нэр олдсонгүй'
  const otherName = spaceInfo?.otherDisplayName || 'Хосын мэдээлэл олдсонгүй'
  const tomorrowInputValue = useMemo(() => getLocalDateInputValue(1), [])

  useEffect(() => {
    setCategory(activeSection === 'notes' ? 'just_because' : 'miss_me')
  }, [activeSection])

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!openingEnvelope) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpeningEnvelope(null)
        setOpenedLetter(null)
        setOpenError('')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openingEnvelope])

  useEffect(() => {
    if (!spaceId || !supabase) {
      setLetters([])
      setLoaded(false)
      setLoading(spaceLoading)
      setError(spaceError)
      return
    }

    const db = supabase
    let active = true
    setLetters([])
    setLoaded(false)
    setLoading(true)
    setError('')

    const channel = db
      .channel(`letters-${spaceId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'letters',
        filter: `space_id=eq.${spaceId}`,
      }, payload => {
        if (!active) return
        const incoming = payload.new
        if (isLetterEnvelope(incoming) && incoming.space_id === spaceId) {
          setLetters(previous => mergeLetters(previous, [incoming]))
        }
      })
      .subscribe()

    async function loadLetters() {
      try {
        const { data, error: queryError } = await db
          .from('letters')
          .select('id, space_id, sender_id, recipient_id, sender_name, category, title, unlock_at, read_at, created_at')
          .eq('space_id', spaceId)
          .order('created_at', { ascending: false })

        if (queryError) throw queryError
        if (active) {
          const validRows = (data ?? []).filter(isLetterEnvelope)
          setLetters(mergeLetters([], validRows))
          setLoaded(true)
        }
      } catch {
        if (active) {
          setError('Захидлуудыг уншиж чадсангүй. Letters migration болон RLS тохиргоог шалгана уу.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    void loadLetters()
    return () => {
      active = false
      void db.removeChannel(channel)
    }
  }, [spaceId, spaceLoading, spaceError])

  const counts = useMemo(() => {
    let received = 0
    let unread = 0
    let sent = 0
    let locked = 0

    for (const letter of letters) {
      const isMine = letter.sender_id === userId
      const isLocked = Boolean(letter.unlock_at && new Date(letter.unlock_at).getTime() > nowMs)
      if (isMine) {
        sent += 1
      } else {
        received += 1
        if (!letter.read_at) unread += 1
      }
      if (isLocked) locked += 1
    }

    return { all: letters.length, received, unread, sent, locked }
  }, [letters, userId, nowMs])

  const filteredLetters = useMemo(() => {
    return letters.filter(letter => {
      const isMine = letter.sender_id === userId
      const isLocked = Boolean(letter.unlock_at && new Date(letter.unlock_at).getTime() > nowMs)
      if (filter === 'received') return !isMine
      if (filter === 'unread') return !isMine && !letter.read_at
      if (filter === 'sent') return isMine
      if (filter === 'locked') return isLocked
      return true
    })
  }, [letters, filter, userId, nowMs])

  async function handleSendLetter(event: React.FormEvent) {
    event.preventDefault()
    if (!supabase || !spaceId || sending) return

    const cleanTitle = title.trim()
    const cleanBody = body.trim()
    setFormError('')
    setNotice('')

    if (!cleanTitle) {
      setFormError('Захидлын гарчгийг оруулна уу.')
      return
    }
    if (!cleanBody) {
      setFormError('Захидлын үндсэн текстийг бичнэ үү.')
      return
    }

    let unlockAtIso: string | null = null
    if (lockEnabled) {
      if (!unlockDate) {
        setFormError('Нээгдэх өдрийг сонгоно уу.')
        return
      }
      const todayStr = getLocalDateInputValue(0)
      if (unlockDate <= todayStr) {
        setFormError('Нээгдэх өдөр нь маргааш буюу ирээдүйн өдөр байх ёстой.')
        return
      }
      const parsed = new Date(`${unlockDate}T00:00:00`)
      if (Number.isNaN(parsed.getTime())) {
        setFormError('Зөв огноо сонгоно уу.')
        return
      }
      unlockAtIso = parsed.toISOString()
    }

    setSending(true)
    try {
      const { data, error: rpcError } = await supabase.rpc('send_letter', {
        p_space_id: spaceId,
        p_recipient_id: spaceInfo?.otherUserId ?? null,
        p_category: category,
        p_title: cleanTitle,
        p_body: cleanBody,
        p_unlock_at: unlockAtIso,
      })

      if (rpcError) throw rpcError
      if (isLetterEnvelope(data)) {
        setLetters(previous => mergeLetters(previous, [data]))
      }

      setTitle('')
      setBody('')
      setLockEnabled(false)
      setUnlockDate('')
      setComposerOpen(false)
      setNotice(
        unlockAtIso
          ? `Таны захидал битүүмжлэгдэж хадгалагдлаа (${formatDate(unlockAtIso)} хүртэл түгжээтэй).`
          : 'Таны захидал амжилттай илгээгдлээ ♡'
      )
    } catch {
      setFormError('Захидал илгээж чадсангүй. Эрх болон database migration-аа шалгана уу.')
    } finally {
      setSending(false)
    }
  }

  async function handleOpenEnvelope(letter: LetterEnvelope) {
    const currentNow = Date.now()
    setNowMs(currentNow)
    setNotice('')

    if (letter.unlock_at && new Date(letter.unlock_at).getTime() > currentNow) {
      setShakingId(letter.id)
      window.setTimeout(() => {
        setShakingId(current => (current === letter.id ? null : current))
      }, 550)
      setNotice(`"${letter.title}" захидлыг ${formatDate(letter.unlock_at)} хүртэл нээх боломжгүй.`)
      return
    }

    if (!supabase) return

    setOpeningEnvelope(letter)
    setOpenedLetter(null)
    setOpenError('')
    setOpeningLoading(true)

    try {
      const { data, error: rpcError } = await supabase.rpc('open_letter', {
        p_letter_id: letter.id,
      })

      if (rpcError) {
        if (rpcError.message.includes('LETTER_LOCKED')) {
          throw new Error('Энэ захидлыг заасан өдрөөс өмнө нээх боломжгүй.')
        }
        throw new Error('Захидлыг нээж чадсангүй. Дахин оролдоно уу.')
      }

      const row = Array.isArray(data) ? data[0] : data
      if (!row || typeof row !== 'object' || typeof (row as Record<string, unknown>).body !== 'string') {
        throw new Error('Захидлын агуулга олдсонгүй.')
      }

      const full = row as OpenedLetter
      setOpenedLetter(full)
      if (isLetterEnvelope(full)) {
        setLetters(previous => mergeLetters(previous, [full]))
      }
    } catch (err) {
      setOpenError(err instanceof Error ? err.message : 'Захидлыг нээхэд алдаа гарлаа.')
    } finally {
      setOpeningLoading(false)
    }
  }

  function closeReader() {
    setOpeningEnvelope(null)
    setOpenedLetter(null)
    setOpenError('')
    setOpeningLoading(false)
  }

  function resolveSenderDisplay(letter: LetterEnvelope) {
    if (letter.sender_id === userId) return currentName
    return letter.sender_name || otherName
  }

  function resolveRecipientDisplay(letter: LetterEnvelope) {
    if (letter.sender_id === userId) return otherName
    return currentName
  }

  const pageHeading = activeSection === 'notes' ? 'Love Notes & Letters' : 'Open When Letters'
  const pageCopy = activeSection === 'notes'
    ? 'Бие биедээ үлдээх хайрын захиа, нандин үгс.'
    : 'Тохирох мөч, сэтгэл хөдлөлдөө зориулж нээх дугтуйтай захидлууд.'

  return (
    <div className="content letters-content">
      <button className="back-link letters-back" onClick={() => setSection('home')}>
        OUR SPACE / HOME
      </button>

      <section className="letters-hero">
        <div className="letters-hero-main">
          <div className="letters-hero-icon">
            <Mail size={22} />
          </div>
          <div>
            <p className="eyebrow">OUR CONNECTION</p>
            <h1>{pageHeading}</h1>
            <p className="muted letters-subtitle">
              {pageCopy} · <span>{currentName} ♡ {otherName}</span>
            </p>
          </div>
        </div>

        <div className="letters-hero-actions">
          <div className="letters-unread-pill" title="Танд ирсэн уншаагүй захидал">
            <Heart size={13} fill={counts.unread > 0 ? 'currentColor' : 'none'} />
            <span>{counts.unread} уншаагүй</span>
          </div>
          <button
            type="button"
            className="primary-btn letters-compose-btn"
            onClick={() => {
              setComposerOpen(open => !open)
              setFormError('')
            }}
            disabled={!spaceId || spaceLoading}
          >
            {composerOpen ? <X size={16} /> : <Plus size={16} />}
            {composerOpen ? 'Болих' : 'Захидал бичих'}
          </button>
        </div>
      </section>

      {error && (
        <div className="letters-banner letters-banner-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="letters-banner letters-banner-notice" role="status">
          <Sparkles size={15} />
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Мэдэгдэл хаах">
            <X size={14} />
          </button>
        </div>
      )}

      {composerOpen && (
        <section className="letters-composer-card" aria-label="Шинэ захидал бичих">
          <div className="letters-composer-top">
            <div>
              <p className="eyebrow">SEAL A NEW ENVELOPE</p>
              <h2>Шинэ захидал бичих</h2>
            </div>
            <div className="letters-participants">
              <span>Бичсэн: <strong>{currentName}</strong></span>
              <span>Хүлээн авагч: <strong>{otherName}</strong></span>
            </div>
          </div>

          <form onSubmit={handleSendLetter} className="letters-form">
            <div className="letters-field">
              <span className="letters-label">Зориулалтын төрөл сонгох</span>
              <div className="letters-category-grid">
                {LETTER_CATEGORIES.map(item => {
                  const selected = category === item.id
                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={`letters-cat-pill tone-${item.tone} ${selected ? 'selected' : ''}`}
                      onClick={() => setCategory(item.id)}
                    >
                      <strong>{item.label}</strong>
                      <small>{item.subtitle}</small>
                    </button>
                  )
                })}
              </div>
            </div>

            <label className="letters-field">
              <span className="letters-label">Захидлын гарчиг</span>
              <input
                type="text"
                value={title}
                onChange={event => setTitle(event.target.value)}
                placeholder="Жишээ нь: Намайг санах үедээ уншаарай ♡"
                maxLength={160}
                required
              />
            </label>

            <label className="letters-field">
              <span className="letters-label">Захидлын үндсэн текст</span>
              <textarea
                rows={6}
                value={body}
                onChange={event => setBody(event.target.value)}
                placeholder="Сэтгэлийнхээ үгийг энд бичээрэй…"
                maxLength={10000}
                required
              />
            </label>

            <div className="letters-lock-box">
              <label className="letters-lock-toggle">
                <input
                  type="checkbox"
                  checked={lockEnabled}
                  onChange={event => {
                    setLockEnabled(event.target.checked)
                    if (!event.target.checked) setUnlockDate('')
                  }}
                />
                <LockKeyhole size={15} />
                <span>Тодорхой өдөр хүртэл нээх боломжгүй болгох</span>
              </label>

              {lockEnabled && (
                <div className="letters-date-row">
                  <label className="letters-date-label">
                    <span>Нээгдэх өдөр</span>
                    <input
                      type="date"
                      min={tomorrowInputValue}
                      value={unlockDate}
                      onChange={event => setUnlockDate(event.target.value)}
                      required
                    />
                  </label>
                  <p className="muted tiny">
                    {unlockDate
                      ? `Энэ захидал ${unlockDate} хүртэл түгжээтэй байх бөгөөд хугацаанаас өмнө нээгдэхгүй.`
                      : 'Нээгдэхийг зөвшөөрөх ирээдүйн өдрийг сонгоно уу.'}
                  </p>
                </div>
              )}
            </div>

            {formError && <p className="error" role="alert">{formError}</p>}

            <div className="letters-form-actions">
              <button
                type="button"
                className="letters-secondary-btn"
                onClick={() => setComposerOpen(false)}
                disabled={sending}
              >
                Хаах
              </button>
              <button
                type="submit"
                className="primary-btn letters-submit-btn"
                disabled={sending || !spaceId}
              >
                <Send size={15} />
                {sending ? 'Битүүмжилж байна…' : 'Захидал илгээх'}
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="letters-filter-bar" role="tablist" aria-label="Захидлын шүүлтүүр">
        {([
          { id: 'all', label: 'Бүгд', count: counts.all },
          { id: 'received', label: 'Танд ирсэн', count: counts.received },
          { id: 'unread', label: 'Уншаагүй', count: counts.unread },
          { id: 'sent', label: 'Таны илгээсэн', count: counts.sent },
          { id: 'locked', label: 'Түгжээтэй', count: counts.locked },
        ] as const).map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            className={`letters-filter-tab ${filter === tab.id ? 'active' : ''}`}
            onClick={() => setFilter(tab.id)}
          >
            <span>{tab.label}</span>
            <small>{tab.count}</small>
          </button>
        ))}
      </div>

      {loading && (
        <div className="letters-state-card" role="status">
          <div className="loader" />
          <p>Дугтуйтай захидлуудыг ачаалж байна…</p>
        </div>
      )}

      {!loading && !loaded && !spaceLoading && !spaceError && !error && (
        <div className="letters-state-card">
          <p>Shared space-ийн мэдээлэл олдсонгүй.</p>
        </div>
      )}

      {!loading && loaded && letters.length === 0 && (
        <div className="letters-empty-card">
          <div className="letters-empty-envelope">
            <Heart size={24} fill="currentColor" />
          </div>
          <h2>Одоогоор захидал алга байна</h2>
          <p className="muted">
            Хамгийн эхний "Open When" эсвэл хайрын захидлаа бичиж, дугтуйнд хийж үлдээгээрэй.
          </p>
          <button
            type="button"
            className="primary-btn"
            onClick={() => setComposerOpen(true)}
            disabled={!spaceId}
          >
            <Plus size={16} /> Эхний захидлаа бичих
          </button>
        </div>
      )}

      {!loading && loaded && letters.length > 0 && filteredLetters.length === 0 && (
        <div className="letters-state-card">
          <p>Энэ ангилалд тохирох захидал одоогоор алга.</p>
          <button
            type="button"
            className="letters-secondary-btn"
            onClick={() => setFilter('all')}
          >
            Бүх захидлыг харах
          </button>
        </div>
      )}

      {!loading && filteredLetters.length > 0 && (
        <div className="envelope-grid">
          {filteredLetters.map(letter => {
            const cat = getCategoryMeta(letter.category)
            const isMine = letter.sender_id === userId
            const isLocked = Boolean(letter.unlock_at && new Date(letter.unlock_at).getTime() > nowMs)
            const isUnread = !isMine && !letter.read_at
            const isRead = Boolean(letter.read_at)
            const daysLeft = letter.unlock_at ? getDaysUntil(letter.unlock_at, nowMs) : 0

            return (
              <button
                type="button"
                key={letter.id}
                onClick={() => void handleOpenEnvelope(letter)}
                className={[
                  'envelope-card',
                  `tone-${cat.tone}`,
                  isLocked ? 'is-locked' : '',
                  isUnread ? 'is-unread' : '',
                  isRead ? 'is-read' : '',
                  shakingId === letter.id ? 'is-shaking' : '',
                ].filter(Boolean).join(' ')}
              >
                <div className="envelope-flap" aria-hidden="true">
                  <span className="envelope-seal">
                    {isLocked
                      ? <LockKeyhole size={14} />
                      : isRead
                        ? <MailOpen size={14} />
                        : <Heart size={14} fill={isUnread ? 'currentColor' : 'none'} />}
                  </span>
                </div>

                <div className="envelope-body">
                  <div className="envelope-top-row">
                    <span className={`envelope-cat tone-${cat.tone}`}>{cat.label}</span>
                    {isLocked ? (
                      <span className="envelope-status status-locked">
                        <LockKeyhole size={11} /> Түгжээтэй
                      </span>
                    ) : isUnread ? (
                      <span className="envelope-status status-unread">
                        <span className="unread-dot" /> Уншаагүй
                      </span>
                    ) : isMine && !isRead ? (
                      <span className="envelope-status status-sent">
                        <Clock3 size={11} /> Илгээсэн · Уншаагүй
                      </span>
                    ) : (
                      <span className="envelope-status status-read">
                        <Check size={11} /> {isMine ? 'Илгээсэн · Уншсан' : 'Уншсан'}
                      </span>
                    )}
                  </div>

                  <h3 className="envelope-title">{letter.title}</h3>
                  <p className="envelope-sub">{cat.subtitle}</p>

                  <div className="envelope-meta">
                    <span>Бичсэн: <strong>{resolveSenderDisplay(letter)}</strong></span>
                    <span>Хэнд: <strong>{resolveRecipientDisplay(letter)}</strong></span>
                  </div>

                  {isLocked && letter.unlock_at && (
                    <div className="envelope-lock-pill">
                      <CalendarDays size={12} />
                      <span>
                        {formatDate(letter.unlock_at)}-нд нээгдэнэ ({daysLeft} өдөр үлдлээ)
                      </span>
                    </div>
                  )}

                  <div className="envelope-footer">
                    <time dateTime={letter.created_at}>{formatDate(letter.created_at)}</time>
                    <span className="envelope-cta">
                      {isLocked ? 'Хугацаа хүлээж байна' : 'Нээж унших →'}
                    </span>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {openingEnvelope && (
        <div
          className="letter-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="opened-letter-title"
          onClick={closeReader}
        >
          <div className="letter-modal-stage" onClick={event => event.stopPropagation()}>
            <div className="letter-unfold-envelope" aria-hidden="true">
              <div className="letter-unfold-flap" />
            </div>

            <article className="letter-sheet">
              <button
                type="button"
                className="letter-close-btn"
                onClick={closeReader}
                aria-label="Захидал хаах"
              >
                <X size={18} />
              </button>

              <div className="letter-sheet-head">
                <span className={`envelope-cat tone-${getCategoryMeta(openingEnvelope.category).tone}`}>
                  {getCategoryMeta(openingEnvelope.category).label}
                </span>
                <h2 id="opened-letter-title">{openingEnvelope.title}</h2>
                <div className="letter-sheet-meta">
                  <span>Бичсэн: <strong>{resolveSenderDisplay(openingEnvelope)}</strong></span>
                  <span>Хүлээн авагч: <strong>{resolveRecipientDisplay(openingEnvelope)}</strong></span>
                  <span>Огноо: {formatDateTime(openingEnvelope.created_at)}</span>
                </div>
              </div>

              <div className="letter-sheet-divider">
                <span>♡</span>
              </div>

              {openingLoading && (
                <div className="letter-sheet-loading" role="status">
                  <div className="loader" />
                  <p>Дугтуйг нээж байна…</p>
                </div>
              )}

              {openError && (
                <div className="letters-banner letters-banner-error" role="alert">
                  <span>{openError}</span>
                </div>
              )}

              {!openingLoading && !openError && openedLetter && (
                <>
                  <div className="letter-sheet-body">
                    <p>{openedLetter.body}</p>
                  </div>

                  <footer className="letter-sheet-footer">
                    <div className="letter-read-stamp">
                      {openedLetter.read_at ? (
                        <>
                          <Check size={13} />
                          <span>Уншсан · {formatDateTime(openedLetter.read_at)}</span>
                        </>
                      ) : (
                        <>
                          <Mail size={13} />
                          <span>Хүлээн авагч хараахан уншаагүй байна</span>
                        </>
                      )}
                    </div>
                    <span className="letter-signoff">
                      With love, {resolveSenderDisplay(openedLetter)} ♡
                    </span>
                  </footer>
                </>
              )}
            </article>
          </div>
        </div>
      )}
    </div>
  )
}
