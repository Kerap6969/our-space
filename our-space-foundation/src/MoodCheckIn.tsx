import { useEffect, useMemo, useState } from 'react'
import {
  CalendarDays, Check, ChevronLeft, ChevronRight,
  Clock3, Heart, Smile, Sparkles, X
} from 'lucide-react'
import { supabase } from './supabase'
import './mood.css'

export type MoodType =
  | 'great'
  | 'happy'
  | 'calm'
  | 'normal'
  | 'sad'
  | 'stressed'
  | 'tired'
  | 'loved'

export type MoodEntry = {
  id: string
  space_id: string
  user_id: string
  mood: MoodType
  note: string | null
  mood_date: string
  created_at: string
  updated_at: string
}

export type MoodSpaceInfo = {
  id: string
  name: string
  currentDisplayName: string | null
  otherUserId: string | null
  otherDisplayName: string | null
}

type HistoryView = 'list' | 'calendar'

const MOOD_OPTIONS: {
  id: MoodType
  emoji: string
  label: string
  tone: string
}[] = [
  { id: 'great', emoji: '😊', label: 'Маш гоё', tone: 'peach' },
  { id: 'happy', emoji: '🥰', label: 'Аз жаргалтай', tone: 'blush' },
  { id: 'calm', emoji: '😌', label: 'Тайван', tone: 'sage' },
  { id: 'normal', emoji: '😐', label: 'Энгийн', tone: 'sand' },
  { id: 'sad', emoji: '😔', label: 'Гунигтай', tone: 'mist' },
  { id: 'stressed', emoji: '😣', label: 'Стресстэй', tone: 'clay' },
  { id: 'tired', emoji: '😴', label: 'Ядарсан', tone: 'dusk' },
  { id: 'loved', emoji: '🤍', label: 'Хайр мэдэрч байна', tone: 'rose' },
]

const WEEKDAYS = ['Да', 'Мя', 'Лх', 'Пү', 'Ба', 'Бя', 'Ня']

function isMoodType(value: unknown): value is MoodType {
  return MOOD_OPTIONS.some(option => option.id === value)
}

function isMoodEntry(value: unknown): value is MoodEntry {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string'
    && typeof row.space_id === 'string'
    && typeof row.user_id === 'string'
    && isMoodType(row.mood)
    && (row.note === null || typeof row.note === 'string')
    && typeof row.mood_date === 'string'
    && typeof row.created_at === 'string'
    && typeof row.updated_at === 'string'
}

function mergeMoods(existing: MoodEntry[], incoming: MoodEntry[]) {
  const map = new Map(existing.map(entry => [entry.id, entry]))
  incoming.forEach(entry => map.set(entry.id, entry))
  return [...map.values()].sort((a, b) => {
    const dateOrder = b.mood_date.localeCompare(a.mood_date)
    if (dateOrder !== 0) return dateOrder
    return b.updated_at.localeCompare(a.updated_at)
  })
}

function getMoodMeta(mood: MoodType) {
  return MOOD_OPTIONS.find(option => option.id === mood) ?? MOOD_OPTIONS[0]
}

function getLocalDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseDateKey(dateKey: string) {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function formatDateLabel(dateKey: string, todayKey: string) {
  if (dateKey === todayKey) return 'Өнөөдөр'
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (dateKey === getLocalDateString(yesterday)) return 'Өчигдөр'

  return parseDateKey(dateKey).toLocaleDateString('mn-MN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  })
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('mn-MN', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getMonthDays(year: number, month: number) {
  const firstDay = new Date(year, month, 1)
  const totalDays = new Date(year, month + 1, 0).getDate()
  // Monday-first grid offset (0..6)
  const leadingBlanks = (firstDay.getDay() + 6) % 7
  const cells: (string | null)[] = Array(leadingBlanks).fill(null)

  for (let day = 1; day <= totalDays; day += 1) {
    const mm = String(month + 1).padStart(2, '0')
    const dd = String(day).padStart(2, '0')
    cells.push(`${year}-${mm}-${dd}`)
  }

  return cells
}

export function MoodCheckIn({
  userId,
  spaceInfo,
  spaceLoading,
  spaceError,
  setSection,
}: {
  userId: string
  spaceInfo: MoodSpaceInfo | null
  spaceLoading: boolean
  spaceError: string
  setSection: (s: 'home') => void
}) {
  const [moods, setMoods] = useState<MoodEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [todayKey, setTodayKey] = useState(() => getLocalDateString())
  const [selectedMood, setSelectedMood] = useState<MoodType>('loved')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const [historyView, setHistoryView] = useState<HistoryView>('list')
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date()
    return { year: now.getFullYear(), month: now.getMonth() }
  })
  const [selectedDateKey, setSelectedDateKey] = useState(() => getLocalDateString())

  const spaceId = spaceInfo?.id
  const currentName = spaceInfo?.currentDisplayName || 'Таны нэр олдсонгүй'
  const otherName = spaceInfo?.otherDisplayName || 'Хосын мэдээлэл олдсонгүй'

  // Keep today's local date accurate if the tab stays open past midnight
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = getLocalDateString()
      setTodayKey(prev => (prev === next ? prev : next))
    }, 60000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!spaceId || !supabase) {
      setMoods([])
      setLoaded(false)
      setLoading(spaceLoading)
      setError(spaceError)
      return
    }

    const db = supabase
    let active = true
    setMoods([])
    setLoaded(false)
    setLoading(true)
    setError('')

    const channel = db
      .channel(`moods-${spaceId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'moods',
        filter: `space_id=eq.${spaceId}`,
      }, payload => {
        if (!active) return
        const incoming = payload.new
        if (isMoodEntry(incoming) && incoming.space_id === spaceId) {
          setMoods(previous => mergeMoods(previous, [incoming]))
        }
      })
      .subscribe(status => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setError('Realtime холболт үүссэнгүй. Supabase Realtime тохиргоог шалгана уу.')
        }
      })

    async function loadMoods() {
      try {
        const { data, error: queryError } = await db
          .from('moods')
          .select('id, space_id, user_id, mood, note, mood_date, created_at, updated_at')
          .eq('space_id', spaceId)
          .order('mood_date', { ascending: false })
          .order('updated_at', { ascending: false })

        if (queryError) throw queryError
        if (active) {
          const validRows = (data ?? []).filter(isMoodEntry)
          setMoods(mergeMoods([], validRows))
          setLoaded(true)
        }
      } catch {
        if (active) {
          setError('Mood түүхийг уншиж чадсангүй. Moods migration болон RLS тохиргоог шалгана уу.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    void loadMoods()
    return () => {
      active = false
      void db.removeChannel(channel)
    }
  }, [spaceId, spaceLoading, spaceError])

  const todayMine = useMemo(
    () => moods.find(entry => entry.user_id === userId && entry.mood_date === todayKey) ?? null,
    [moods, userId, todayKey]
  )

  const todayPartner = useMemo(
    () => moods.find(entry => entry.user_id !== userId && entry.mood_date === todayKey) ?? null,
    [moods, userId, todayKey]
  )

  // Sync form inputs with today's saved mood when loaded or updated
  useEffect(() => {
    if (todayMine) {
      setSelectedMood(todayMine.mood)
      setNote(todayMine.note ?? '')
    }
  }, [todayMine])

  const groupedByDate = useMemo(() => {
    const map = new Map<string, { mine: MoodEntry | null; partner: MoodEntry | null }>()
    for (const entry of moods) {
      const bucket = map.get(entry.mood_date) ?? { mine: null, partner: null }
      if (entry.user_id === userId) {
        bucket.mine = entry
      } else {
        bucket.partner = entry
      }
      map.set(entry.mood_date, bucket)
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [moods, userId])

  const dateMap = useMemo(() => new Map(groupedByDate), [groupedByDate])

  const calendarCells = useMemo(
    () => getMonthDays(calendarMonth.year, calendarMonth.month),
    [calendarMonth]
  )

  const monthTitle = useMemo(() => {
    return new Date(calendarMonth.year, calendarMonth.month, 1).toLocaleDateString('mn-MN', {
      year: 'numeric',
      month: 'long',
    })
  }, [calendarMonth])

  const selectedDayEntries = dateMap.get(selectedDateKey) ?? { mine: null, partner: null }

  async function handleSaveMood(event: React.FormEvent) {
    event.preventDefault()
    if (!supabase || !spaceId || saving) return

    setSaving(true)
    setFormError('')
    setNotice('')

    const cleanNote = note.trim()
    try {
      const { data, error: upsertError } = await supabase
        .from('moods')
        .upsert(
          {
            space_id: spaceId,
            user_id: userId,
            mood: selectedMood,
            note: cleanNote.length > 0 ? cleanNote : null,
            mood_date: todayKey,
          },
          { onConflict: 'user_id,mood_date' }
        )
        .select('id, space_id, user_id, mood, note, mood_date, created_at, updated_at')
        .single()

      if (upsertError) throw upsertError
      if (isMoodEntry(data)) {
        setMoods(previous => mergeMoods(previous, [data]))
      }

      setNotice(
        todayMine
          ? 'Өнөөдрийн сэтгэл санааны тэмдэглэл шинэчлэгдлээ ♡'
          : 'Өнөөдрийн сэтгэл санаа хадгалагдлаа ♡'
      )
    } catch {
      setFormError('Mood хадгалж чадсангүй. Эрх болон database migration-аа шалгана уу.')
    } finally {
      setSaving(false)
    }
  }

  function shiftMonth(delta: number) {
    setCalendarMonth(prev => {
      const next = new Date(prev.year, prev.month + delta, 1)
      return { year: next.getFullYear(), month: next.getMonth() }
    })
  }

  return (
    <div className="content mood-content">
      <button className="back-link mood-back" onClick={() => setSection('home')}>
        OUR SPACE / HOME
      </button>

      <section className="mood-hero">
        <div className="mood-hero-main">
          <div className="mood-hero-icon">
            <Smile size={22} />
          </div>
          <div>
            <p className="eyebrow">OUR LIFE</p>
            <h1>Mood Check-in</h1>
            <p className="muted mood-subtitle">
              Өнөөдөр сэтгэл санаа чинь ямар байна? · <span>{currentName} ♡ {otherName}</span>
            </p>
          </div>
        </div>
        <div className="mood-today-pill">
          <CalendarDays size={13} />
          <span>{formatDateLabel(todayKey, todayKey)} · {todayKey}</span>
        </div>
      </section>

      {error && (
        <div className="mood-banner mood-banner-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="mood-banner mood-banner-notice" role="status">
          <Sparkles size={15} />
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Мэдэгдэл хаах">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Couple's Today Mood Cards */}
      <section className="mood-pair-grid" aria-label="Өнөөдрийн сэтгэл санаа">
        <article className={`mood-person-card ${todayMine ? `tone-${getMoodMeta(todayMine.mood).tone}` : ''}`}>
          <div className="mood-person-head">
            <span className="mood-person-tag">ТАНЫ ӨНӨӨДӨР</span>
            <strong>{currentName}</strong>
          </div>
          {todayMine ? (
            <div className="mood-person-body">
              <span className="mood-big-emoji" aria-hidden="true">
                {getMoodMeta(todayMine.mood).emoji}
              </span>
              <div className="mood-person-info">
                <h3>{getMoodMeta(todayMine.mood).label}</h3>
                {todayMine.note ? (
                  <p className="mood-person-note">“{todayMine.note}”</p>
                ) : (
                  <p className="mood-person-muted">Тайлбар бичээгүй байна</p>
                )}
                <small>Шинэчилсэн: {formatTime(todayMine.updated_at)}</small>
              </div>
            </div>
          ) : (
            <div className="mood-person-empty">
              <Heart size={18} />
              <p>Та өнөөдрийн mood-ээ хараахан сонгоогүй байна.</p>
            </div>
          )}
        </article>

        <article className={`mood-person-card partner ${todayPartner ? `tone-${getMoodMeta(todayPartner.mood).tone}` : ''}`}>
          <div className="mood-person-head">
            <span className="mood-person-tag">ХОСЫН ӨНӨӨДӨР</span>
            <strong>{otherName}</strong>
          </div>
          {todayPartner ? (
            <div className="mood-person-body">
              <span className="mood-big-emoji" aria-hidden="true">
                {getMoodMeta(todayPartner.mood).emoji}
              </span>
              <div className="mood-person-info">
                <h3>{getMoodMeta(todayPartner.mood).label}</h3>
                {todayPartner.note ? (
                  <p className="mood-person-note">“{todayPartner.note}”</p>
                ) : (
                  <p className="mood-person-muted">Тайлбар бичээгүй байна</p>
                )}
                <small>Шинэчилсэн: {formatTime(todayPartner.updated_at)}</small>
              </div>
            </div>
          ) : (
            <div className="mood-person-empty">
              <Sparkles size={18} />
              <p>{otherName} өнөөдрийн mood-ээ хараахан оруулаагүй байна.</p>
            </div>
          )}
        </article>
      </section>

      {/* Daily Check-in Composer */}
      <section className="mood-checkin-card">
        <div className="mood-checkin-head">
          <div>
            <p className="eyebrow">DAILY CHECK-IN</p>
            <h2>{todayMine ? 'Өнөөдрийн mood-ээ засах' : 'Өнөөдрийн mood-ээ сонгох'}</h2>
          </div>
          {todayMine && (
            <span className="mood-saved-badge">
              <Check size={12} /> Өнөөдөр хадгалсан
            </span>
          )}
        </div>

        <form onSubmit={handleSaveMood} className="mood-form">
          <div className="mood-emoji-grid" role="radiogroup" aria-label="Сэтгэл санааны сонголтууд">
            {MOOD_OPTIONS.map(option => {
              const selected = selectedMood === option.id
              return (
                <button
                  type="button"
                  key={option.id}
                  role="radio"
                  aria-checked={selected}
                  className={`mood-option tone-${option.tone} ${selected ? 'selected' : ''}`}
                  onClick={() => setSelectedMood(option.id)}
                  disabled={!spaceId || saving}
                >
                  <span className="mood-option-emoji" aria-hidden="true">{option.emoji}</span>
                  <span className="mood-option-label">{option.label}</span>
                </button>
              )
            })}
          </div>

          <label className="mood-note-field">
            <div className="mood-note-top">
              <span>Нэмэлт тайлбар (заавал биш)</span>
              <small className="muted">{note.length}/1000</small>
            </div>
            <textarea
              rows={3}
              value={note}
              onChange={event => setNote(event.target.value)}
              placeholder="Өнөөдөр юу болсон эсвэл ямар мэдрэмж төрж байгаагаа бичиж болно…"
              maxLength={1000}
              disabled={!spaceId || saving}
            />
          </label>

          {formError && <p className="error" role="alert">{formError}</p>}

          <div className="mood-form-footer">
            <span className="muted tiny">
              Өдөрт нэг удаа хадгалагдах ба өдрийн турш дахин засах боломжтой.
            </span>
            <button
              type="submit"
              className="primary-btn mood-save-btn"
              disabled={!spaceId || spaceLoading || saving}
            >
              {saving ? 'Хадгалж байна…' : todayMine ? 'Mood шинэчлэх' : 'Mood хадгалах'}
            </button>
          </div>
        </form>
      </section>

      {/* History Section */}
      <section className="mood-history-section">
        <div className="mood-history-head">
          <div>
            <p className="eyebrow">MOOD HISTORY</p>
            <h2>Өмнөх өдрүүдийн тэмдэглэл</h2>
          </div>

          <div className="mood-view-toggle" role="tablist" aria-label="Түүх харах хэлбэр">
            <button
              type="button"
              role="tab"
              aria-selected={historyView === 'list'}
              className={historyView === 'list' ? 'active' : ''}
              onClick={() => setHistoryView('list')}
            >
              <Clock3 size={14} /> Жагсаалт
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={historyView === 'calendar'}
              className={historyView === 'calendar' ? 'active' : ''}
              onClick={() => setHistoryView('calendar')}
            >
              <CalendarDays size={14} /> Хуанли
            </button>
          </div>
        </div>

        {loading && (
          <div className="mood-state-card" role="status">
            <div className="loader" />
            <p>Сэтгэл санааны түүхийг ачаалж байна…</p>
          </div>
        )}

        {!loading && !loaded && !spaceLoading && !spaceError && !error && (
          <div className="mood-state-card">
            <p>Shared space-ийн мэдээлэл олдсонгүй.</p>
          </div>
        )}

        {!loading && loaded && groupedByDate.length === 0 && (
          <div className="mood-empty-card">
            <div className="mood-empty-icon">🤍</div>
            <h3>Одоогоор mood түүх алга байна</h3>
            <p className="muted">
              Дээрх сонголтоос өнөөдрийн сэтгэл санаагаа хадгалж, та хоёрын хамтын өдрийн тэмдэглэлийг эхлүүлээрэй.
            </p>
          </div>
        )}

        {!loading && loaded && groupedByDate.length > 0 && historyView === 'list' && (
          <div className="mood-timeline">
            {groupedByDate.map(([dateKey, entries]) => (
              <article className="mood-day-card" key={dateKey}>
                <header className="mood-day-header">
                  <strong>{formatDateLabel(dateKey, todayKey)}</strong>
                  <span>{dateKey}</span>
                </header>
                <div className="mood-day-pair">
                  <div className={`mood-mini-entry ${entries.mine ? `tone-${getMoodMeta(entries.mine.mood).tone}` : 'empty'}`}>
                    <span className="mood-mini-who">{currentName}</span>
                    {entries.mine ? (
                      <>
                        <div className="mood-mini-title">
                          <span>{getMoodMeta(entries.mine.mood).emoji}</span>
                          <strong>{getMoodMeta(entries.mine.mood).label}</strong>
                        </div>
                        {entries.mine.note && <p>“{entries.mine.note}”</p>}
                        <small>{formatTime(entries.mine.updated_at)}</small>
                      </>
                    ) : (
                      <p className="mood-mini-empty">Тэмдэглээгүй</p>
                    )}
                  </div>

                  <div className={`mood-mini-entry ${entries.partner ? `tone-${getMoodMeta(entries.partner.mood).tone}` : 'empty'}`}>
                    <span className="mood-mini-who">{otherName}</span>
                    {entries.partner ? (
                      <>
                        <div className="mood-mini-title">
                          <span>{getMoodMeta(entries.partner.mood).emoji}</span>
                          <strong>{getMoodMeta(entries.partner.mood).label}</strong>
                        </div>
                        {entries.partner.note && <p>“{entries.partner.note}”</p>}
                        <small>{formatTime(entries.partner.updated_at)}</small>
                      </>
                    ) : (
                      <p className="mood-mini-empty">Тэмдэглээгүй</p>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {!loading && loaded && historyView === 'calendar' && (
          <div className="mood-calendar-layout">
            <div className="mood-calendar-card">
              <div className="mood-cal-nav">
                <button type="button" onClick={() => shiftMonth(-1)} aria-label="Өмнөх сар">
                  <ChevronLeft size={17} />
                </button>
                <strong>{monthTitle}</strong>
                <button type="button" onClick={() => shiftMonth(1)} aria-label="Дараагийн сар">
                  <ChevronRight size={17} />
                </button>
              </div>

              <div className="mood-cal-weekdays">
                {WEEKDAYS.map(day => <span key={day}>{day}</span>)}
              </div>

              <div className="mood-cal-grid">
                {calendarCells.map((cellDate, index) => {
                  if (!cellDate) {
                    return <div className="mood-cal-blank" key={`blank-${index}`} />
                  }
                  const dayBucket = dateMap.get(cellDate)
                  const dayNum = Number(cellDate.split('-')[2])
                  const isToday = cellDate === todayKey
                  const isSelected = cellDate === selectedDateKey
                  const hasAny = Boolean(dayBucket?.mine || dayBucket?.partner)

                  return (
                    <button
                      type="button"
                      key={cellDate}
                      onClick={() => setSelectedDateKey(cellDate)}
                      className={[
                        'mood-cal-day',
                        isToday ? 'is-today' : '',
                        isSelected ? 'is-selected' : '',
                        hasAny ? 'has-mood' : '',
                      ].filter(Boolean).join(' ')}
                    >
                      <span className="mood-cal-num">{dayNum}</span>
                      <span className="mood-cal-emojis">
                        <span>{dayBucket?.mine ? getMoodMeta(dayBucket.mine.mood).emoji : '·'}</span>
                        <span>{dayBucket?.partner ? getMoodMeta(dayBucket.partner.mood).emoji : '·'}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <aside className="mood-cal-detail">
              <p className="eyebrow">SELECTED DAY</p>
              <h3>{formatDateLabel(selectedDateKey, todayKey)}</h3>
              <span className="mood-cal-date-sub">{selectedDateKey}</span>

              <div className="mood-cal-detail-list">
                <div className={`mood-mini-entry ${selectedDayEntries.mine ? `tone-${getMoodMeta(selectedDayEntries.mine.mood).tone}` : 'empty'}`}>
                  <span className="mood-mini-who">{currentName}</span>
                  {selectedDayEntries.mine ? (
                    <>
                      <div className="mood-mini-title">
                        <span>{getMoodMeta(selectedDayEntries.mine.mood).emoji}</span>
                        <strong>{getMoodMeta(selectedDayEntries.mine.mood).label}</strong>
                      </div>
                      {selectedDayEntries.mine.note && <p>“{selectedDayEntries.mine.note}”</p>}
                      <small>{formatTime(selectedDayEntries.mine.updated_at)}</small>
                    </>
                  ) : (
                    <p className="mood-mini-empty">Энэ өдөр mood тэмдэглээгүй байна</p>
                  )}
                </div>

                <div className={`mood-mini-entry ${selectedDayEntries.partner ? `tone-${getMoodMeta(selectedDayEntries.partner.mood).tone}` : 'empty'}`}>
                  <span className="mood-mini-who">{otherName}</span>
                  {selectedDayEntries.partner ? (
                    <>
                      <div className="mood-mini-title">
                        <span>{getMoodMeta(selectedDayEntries.partner.mood).emoji}</span>
                        <strong>{getMoodMeta(selectedDayEntries.partner.mood).label}</strong>
                      </div>
                      {selectedDayEntries.partner.note && <p>“{selectedDayEntries.partner.note}”</p>}
                      <small>{formatTime(selectedDayEntries.partner.updated_at)}</small>
                    </>
                  ) : (
                    <p className="mood-mini-empty">Энэ өдөр mood тэмдэглээгүй байна</p>
                  )}
                </div>
              </div>
            </aside>
          </div>
        )}
      </section>
    </div>
  )
}
