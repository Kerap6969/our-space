import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import {
  Heart, Home, Images, CalendarDays, MessageCircle, BookOpen, Mail,
  ListChecks, Gamepad2, Clock3, Smile, Sparkles, PawPrint, LogOut,
  LockKeyhole, Menu, X, ArrowUpRight, Settings
} from 'lucide-react'
import { hasSupabaseConfig, supabase } from './supabase'
import { LoveLetters } from './LoveLetters'
import { MoodCheckIn } from './MoodCheckIn'
import { Memories } from './Memories'
import './chat.css'

type Section = 'home' | 'memories' | 'calendar' | 'chat' | 'study' | 'notes' | 'bucket' | 'games' | 'timeline' | 'mood' | 'letters' | 'questions' | 'countdown' | 'diary' | 'pet'
type SpaceInfo = { id: string; name: string; currentDisplayName: string | null; otherUserId: string | null; otherDisplayName: string | null }
type ChatMessage = { id: string; space_id: string; user_id: string; content: string; created_at: string }

const sections: { id: Section; label: string; group: string; icon: typeof Home; description: string }[] = [
  { id: 'memories', label: 'Memories', group: 'OUR LIFE', icon: Images, description: 'Хамтдаа бүтээсэн дурсамжуудаа энд хадгална.' },
  { id: 'timeline', label: 'Timeline', group: 'OUR LIFE', icon: Clock3, description: 'Та хоёрын түүх, онцгой мөчүүд.' },
  { id: 'diary', label: 'Daily Diary', group: 'OUR LIFE', icon: BookOpen, description: 'Зөвхөн хамтын тэмдэглэл.' },
  { id: 'mood', label: 'Mood Check-in', group: 'OUR LIFE', icon: Smile, description: 'Өнөөдрийн сэтгэл санаагаа хуваалцаарай.' },
  { id: 'countdown', label: 'Countdown', group: 'OUR LIFE', icon: CalendarDays, description: 'Та хоёрын хүлээж буй онцгой өдрүүд.' },
  { id: 'calendar', label: 'Calendar', group: 'OUR PLANS', icon: CalendarDays, description: 'Уулзалт, чухал өдөр, хамтын төлөвлөгөө.' },
  { id: 'study', label: 'Study Together', group: 'OUR PLANS', icon: BookOpen, description: 'Хичээл, шалгалт, даалгавраа хамт төлөвлө.' },
  { id: 'bucket', label: 'Bucket List', group: 'OUR PLANS', icon: ListChecks, description: 'Хамтдаа хийж үзэх зүйлсийн жагсаалт.' },
  { id: 'chat', label: 'Private Chat', group: 'OUR CONNECTION', icon: MessageCircle, description: 'Та хоёрын хувийн чат.' },
  { id: 'notes', label: 'Love Notes', group: 'OUR CONNECTION', icon: Mail, description: 'Бие биедээ үлдээх жижигхэн зурвасууд.' },
  { id: 'letters', label: 'Open When Letters', group: 'OUR CONNECTION', icon: Mail, description: 'Тохирох мөчид нь нээгдэх захианууд.' },
  { id: 'questions', label: 'Question Jar', group: 'OUR CONNECTION', icon: Sparkles, description: 'Өдрийн асуултад тус тусдаа хариулаарай.' },
  { id: 'games', label: 'Couple Games', group: 'OUR FUN', icon: Gamepad2, description: 'Хамтдаа тоглох жижиг тоглоомууд.' },
  { id: 'pet', label: 'Our Little Pet', group: 'OUR FUN', icon: PawPrint, description: 'Хоёулаа хамт тэжээх муур.' },
]

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authMessage, setAuthMessage] = useState('')
  const [section, setSection] = useState<Section>('home')
  const [mobileNav, setMobileNav] = useState(false)
  const [spaceInfo, setSpaceInfo] = useState<SpaceInfo | null>(null)
  const [spaceLoading, setSpaceLoading] = useState(false)
  const [spaceError, setSpaceError] = useState('')

  useEffect(() => {
    if (!supabase) { setLoading(false); return }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false) })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])

  const userId = session?.user.id
  useEffect(() => {
    const client = supabase
    if (!userId || !client) {
      setSpaceInfo(null)
      setSpaceError('')
      setSpaceLoading(false)
      return
    }
    const db = client

    let active = true
    async function loadSpaceInfo() {
      setSpaceLoading(true)
      setSpaceError('')
      setSpaceInfo(null)

      try {
        const { data: membership, error: membershipError } = await db
          .from('space_members')
          .select('space_id')
          .eq('user_id', userId)
          .maybeSingle()
        if (membershipError) throw new Error('Shared space-ийн гишүүнчлэлийг уншиж чадсангүй. RLS тохиргоог шалгана уу.')
        if (!membership) throw new Error('Таны бүртгэлд холбоотой shared space олдсонгүй.')

        const [spaceResult, membersResult] = await Promise.all([
          db.from('spaces').select('id, name').eq('id', membership.space_id).maybeSingle(),
          db.from('space_members').select('user_id').eq('space_id', membership.space_id),
        ])
        if (spaceResult.error) throw new Error('Shared space-ийн мэдээллийг уншиж чадсангүй. RLS тохиргоог шалгана уу.')
        if (!spaceResult.data) throw new Error('Гишүүнчлэлтэй холбоотой shared space олдсонгүй.')
        if (membersResult.error) throw new Error('Shared space-ийн гишүүдийг уншиж чадсангүй. RLS тохиргоог шалгана уу.')

        const memberIds = [...new Set((membersResult.data ?? []).map(member => member.user_id))]
        const profileResult = memberIds.length
          ? await db.from('profiles').select('id, display_name').in('id', memberIds)
          : { data: [], error: null }
        if (profileResult.error) throw new Error('Гишүүдийн профайлыг уншиж чадсангүй. RLS тохиргоог шалгана уу.')

        const profiles = profileResult.data ?? []
        const currentProfile = profiles.find(profile => profile.id === userId)
        const otherProfile = profiles.find(profile => profile.id !== userId)
        if (active) {
          setSpaceInfo({
            id: membership.space_id,
            name: spaceResult.data.name,
            currentDisplayName: currentProfile?.display_name || null,
            otherUserId: otherProfile?.id ?? null,
            otherDisplayName: otherProfile?.display_name || null,
          })
        }
      } catch (error) {
        if (active) setSpaceError(error instanceof Error ? error.message : 'Shared space-ийн мэдээллийг ачаалж чадсангүй.')
      } finally {
        if (active) setSpaceLoading(false)
      }
    }

    void loadSpaceInfo()
    return () => { active = false }
  }, [userId])

  async function signIn(e: React.FormEvent) {
    e.preventDefault(); setAuthError(''); setAuthMessage('')
    if (!supabase) return
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setAuthError('Нэвтрэх мэдээлэл буруу байна. Дахин шалгаарай.')
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut()
    setSection('home')
  }

  if (loading) return <div className="center-screen"><div className="loader" /><p>OUR SPACE нээгдэж байна…</p></div>

  if (!hasSupabaseConfig) return <SetupScreen />
  if (!session) return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand-mark"><Heart size={23} fill="currentColor" /></div>
        <p className="eyebrow">A LITTLE WORLD FOR TWO</p>
        <h1>OUR SPACE<span>♡</span></h1>
        <p className="muted auth-copy">Зөвхөн та хоёрын дурсамж, төлөвлөгөө, жижигхэн ертөнц.</p>
        <form onSubmit={signIn} className="auth-form">
          <label>Email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></label>
          <label>Password<input type="password" autoComplete="current-password" required minLength={6} value={password} onChange={e => setPassword(e.target.value)} placeholder="Нууц үг" /></label>
          {authError && <p className="error">{authError}</p>}
          {authMessage && <p className="success">{authMessage}</p>}
          <button className="primary-btn" type="submit">Нэвтрэх <ArrowUpRight size={17} /></button>
        </form>
        <p className="tiny muted">Бүртгэлийг зөвхөн админ Supabase Dashboard-оос үүсгэнэ.</p>
      </div>
    </div>
  )

  const current = sections.find(s => s.id === section)
  const groups = [...new Set(sections.map(s => s.group))]
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'open' : ''}`}>
        <div className="side-brand"><div className="mini-heart"><Heart size={17} fill="currentColor" /></div><div><strong>OUR SPACE</strong><small>just the two of us ♡</small></div><button className="mobile-close" onClick={() => setMobileNav(false)}><X /></button></div>
        <button className={`nav-link ${section === 'home' ? 'selected' : ''}`} onClick={() => { setSection('home'); setMobileNav(false) }}><Home size={17} /> Home</button>
        {groups.map(group => <div className="nav-group" key={group}><p>{group}</p>{sections.filter(s => s.group === group).map(item => { const Icon = item.icon; return <button key={item.id} className={`nav-link ${section === item.id ? 'selected' : ''}`} onClick={() => { setSection(item.id); setMobileNav(false) }}><Icon size={17} />{item.label}</button> })}</div>)}
        <div className="sidebar-bottom"><div className="profile-chip"><div className="avatar">♡</div><div className="profile-text"><strong>{spaceInfo?.currentDisplayName ?? 'Нэр олдсонгүй'}</strong><small>Our space member</small></div><button title="Гарах" onClick={signOut}><LogOut size={16}/></button></div></div>
      </aside>
      {mobileNav && <button className="scrim" aria-label="Close menu" onClick={() => setMobileNav(false)} />}
      <main className="main-area">
        <header className="topbar"><button className="mobile-menu" onClick={() => setMobileNav(true)}><Menu /></button><span className="topbar-label">OUR PRIVATE SPACE</span><div className="top-actions"><span className="online-dot" /> <span>Private</span><button title="Settings"><Settings size={17}/></button></div></header>
        {section === 'home'
          ? <Dashboard setSection={setSection} spaceInfo={spaceInfo} loading={spaceLoading} error={spaceError} />
          : section === 'chat'
            ? <PrivateChat
              userId={session.user.id}
              spaceInfo={spaceInfo}
              spaceLoading={spaceLoading}
              spaceError={spaceError}
              setSection={setSection}
            />
            : section === 'notes' || section === 'letters'
              ? <LoveLetters
                userId={session.user.id}
                activeSection={section}
                spaceInfo={spaceInfo}
                spaceLoading={spaceLoading}
                spaceError={spaceError}
                setSection={setSection}
              />
              : section === 'mood'
                ? <MoodCheckIn
                  userId={session.user.id}
                  spaceInfo={spaceInfo}
                  spaceLoading={spaceLoading}
                  spaceError={spaceError}
                  setSection={setSection}
                />
                : section === 'memories'
                  ? <Memories
                    userId={session.user.id}
                    spaceInfo={spaceInfo}
                    spaceLoading={spaceLoading}
                    spaceError={spaceError}
                    setSection={setSection}
                  />
                  : <SectionPage item={current!} />}
      </main>
    </div>
  )
}

function SetupScreen() {
  return <div className="auth-page"><div className="auth-card setup-card"><div className="brand-mark"><Heart size={23} fill="currentColor"/></div><p className="eyebrow">ALMOST READY</p><h1>OUR SPACE<span>♡</span></h1><h2>Supabase тохиргоо хүлээгдэж байна</h2><p className="muted">Төслийн үндсэн код бэлэн. Нэвтрэх системийг ажиллуулахын тулд Supabase төслөө холбоно.</p><ol><li>Supabase дээр шинэ project үүсгэ.</li><li>Project URL болон anon/publishable key-гээ ав.</li><li>`.env.example` файлыг `.env.local` болгож хуулж, утгуудыг оруул.</li><li>Доорх зааврын дагуу SQL schema-г ажиллуул.</li></ol><p className="tiny muted">Нууц түлхүүр (service_role / secret key)-ийг frontend-д хэзээ ч бүү хий.</p></div></div>
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== 'object' || value === null) return false
  const message = value as Record<string, unknown>
  return typeof message.id === 'string'
    && typeof message.space_id === 'string'
    && typeof message.user_id === 'string'
    && typeof message.content === 'string'
    && typeof message.created_at === 'string'
}

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]) {
  const messages = new Map(existing.map(message => [message.id, message]))
  incoming.forEach(message => messages.set(message.id, message))
  return [...messages.values()].sort((a, b) => a.created_at.localeCompare(b.created_at))
}

function PrivateChat({
  userId,
  spaceInfo,
  spaceLoading,
  spaceError,
  setSection,
}: {
  userId: string
  spaceInfo: SpaceInfo | null
  spaceLoading: boolean
  spaceError: string
  setSection: (s: Section) => void
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [sending, setSending] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const spaceId = spaceInfo?.id

  useEffect(() => {
    if (!spaceId || !supabase) {
      setMessages([])
      setLoaded(false)
      setLoading(spaceLoading)
      setError(spaceError)
      return
    }

    const db = supabase
    let active = true
    setMessages([])
    setLoaded(false)
    setLoading(true)
    setError('')

    const channel = db
      .channel(`private-chat-${spaceId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `space_id=eq.${spaceId}`,
      }, payload => {
        const incoming = payload.new
        if (!isChatMessage(incoming) || incoming.space_id !== spaceId) return
        if (active) setMessages(previous => mergeMessages(previous, [incoming]))
      })
      .subscribe(status => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setError('Realtime холболт үүссэнгүй. Supabase Realtime тохиргоог шалгана уу.')
        }
      })

    async function loadMessages() {
      try {
        const { data, error: queryError } = await db
          .from('messages')
          .select('id, space_id, user_id, content, created_at')
          .eq('space_id', spaceId)
          .order('created_at', { ascending: true })
        if (queryError) throw queryError
        if (active) {
          setMessages(previous => mergeMessages(previous, data ?? []))
          setLoaded(true)
        }
      } catch {
        if (active) setError('Мессежүүдийг уншиж чадсангүй. Migration болон RLS тохиргоог шалгана уу.')
      } finally {
        if (active) setLoading(false)
      }
    }

    void loadMessages()
    return () => {
      active = false
      void db.removeChannel(channel)
    }
  }, [spaceId, spaceLoading, spaceError])

  async function sendMessage(event: React.FormEvent) {
    event.preventDefault()
    const content = draft.trim()
    if (!content || !spaceId || !supabase || sending) return

    setSending(true)
    setError('')
    try {
      const { data, error: insertError } = await supabase
        .from('messages')
        .insert({ space_id: spaceId, user_id: userId, content })
        .select('id, space_id, user_id, content, created_at')
        .single()
      if (insertError) throw insertError
      if (data) setMessages(previous => mergeMessages(previous, [data]))
      setDraft('')
    } catch {
      setError('Мессеж илгээж чадсангүй. Эрх болон database тохиргоог шалгана уу.')
    } finally {
      setSending(false)
    }
  }

  const currentName = spaceInfo?.currentDisplayName || 'Таны нэр олдсонгүй'
  const otherName = spaceInfo?.otherDisplayName || 'Хосын мэдээлэл олдсонгүй'

  return (
    <div className="content chat-content">
      <button className="back-link chat-back" onClick={() => setSection('home')}>OUR SPACE / HOME</button>
      <section className="chat-panel">
        <header className="chat-header">
          <div className="chat-header-icon"><MessageCircle size={20} /></div>
          <div>
            <p className="eyebrow">OUR CONNECTION</p>
            <h1>Private Chat</h1>
            <p className="chat-members">{currentName} <span>♡</span> {otherName}</p>
          </div>
          <span className="chat-lock"><LockKeyhole size={13} /> PRIVATE</span>
        </header>
        {error && <p className="error chat-error" role="alert">{error}</p>}
        <div className="chat-messages" aria-live="polite">
          {loading && <div className="chat-status" role="status"><div className="loader" /><span>Мессежүүдийг ачаалж байна…</span></div>}
          {!loading && !loaded && !spaceLoading && !spaceError && <p className="chat-status">Shared space-ийн мэдээлэл олдсонгүй.</p>}
          {loaded && messages.length === 0 && <div className="chat-empty"><span>♡</span><strong>Яриагаа эндээс эхлүүлээрэй</strong><p>Бие биедээ эхний зурвасаа илгээгээрэй.</p></div>}
          {messages.map(message => {
            const ownMessage = message.user_id === userId
            return (
              <article className={`chat-message ${ownMessage ? 'sent' : 'received'}`} key={message.id}>
                <span className="chat-sender">{ownMessage ? currentName : otherName}</span>
                <p>{message.content}</p>
                <time dateTime={message.created_at}>{new Date(message.created_at).toLocaleTimeString('mn-MN', { hour: '2-digit', minute: '2-digit' })}</time>
              </article>
            )
          })}
        </div>
        <form className="chat-composer" onSubmit={sendMessage}>
          <label className="sr-only" htmlFor="private-chat-message">Мессеж</label>
          <input
            id="private-chat-message"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            placeholder="Зурвасаа бичээрэй…"
            maxLength={4000}
            disabled={!spaceId || loading || !loaded || sending}
          />
          <button className="chat-send" type="submit" disabled={!draft.trim() || !spaceId || loading || !loaded || sending}>
            {sending ? 'Илгээж байна…' : 'Илгээх'} <ArrowUpRight size={16} />
          </button>
        </form>
      </section>
    </div>
  )
}

function Dashboard({ setSection, spaceInfo, loading, error }: { setSection: (s: Section) => void; spaceInfo: SpaceInfo | null; loading: boolean; error: string }) {
  const today = new Date().toLocaleDateString('mn-MN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  return <div className="content"><section className="welcome-panel"><div><p className="eyebrow">YOUR SHARED LITTLE WORLD</p><h1>Welcome to <em>our space.</em></h1><p className="muted">{today} · Өнөөдөр хамтдаа нэг сайхан дурсамж бүтээгээрэй.</p></div><div className="welcome-art"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="heart-blob">♡</div><span className="sparkle s1">✦</span><span className="sparkle s2">✧</span></div></section>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="couple-strip"><div className="couple-person"><div className="avatar large">♡</div><div><strong>{loading ? 'Мэдээлэл ачаалж байна…' : spaceInfo?.currentDisplayName ?? 'Таны нэр олдсонгүй'}</strong><small>You are here</small></div></div><div className="between-heart">♡</div><div className="couple-person"><div className="avatar large second">♡</div><div><strong>{loading ? 'Мэдээлэл ачаалж байна…' : spaceInfo?.otherDisplayName ?? 'Хосын мэдээлэл олдсонгүй'}</strong><small>Your person</small></div></div><div className="private-pill"><LockKeyhole size={13}/> {spaceInfo?.name ?? 'PRIVATE'}</div></div>
    <div className="section-heading"><div><p className="eyebrow">EXPLORE</p><h2>Your little corners</h2></div><span className="muted tiny">14 spaces to share</span></div>
    <div className="feature-grid">{sections.map(item => { const Icon = item.icon; return <button className="feature-card" key={item.id} onClick={() => setSection(item.id)}><div className="feature-icon"><Icon size={20}/></div><strong>{item.label}</strong><span>{item.description}</span><ArrowUpRight className="card-arrow" size={16}/></button> })}</div>
    <footer className="footer">Made with <Heart size={12} fill="currentColor"/> for just the two of us.</footer>
  </div>
}

function SectionPage({ item }: { item: typeof sections[number] }) {
  const Icon = item.icon
  return <div className="content section-content"><button className="back-link" onClick={() => window.location.hash = ''}>OUR SPACE / HOME</button><div className="section-hero"><div className="feature-icon big"><Icon size={27}/></div><p className="eyebrow">{item.group}</p><h1>{item.label}</h1><p className="muted">{item.description}</p></div><div className="coming-card"><Sparkles size={22}/><h2>Энэ хэсгийг дараагийн үе шатанд хөгжүүлнэ.</h2><p>Одоогоор OUR SPACE-ийн үндсэн бүтэц, navigation болон нэвтрэх суурь бэлэн. Энэ хэсгийн бодит үйлдлүүдийг дарааллаар нэмнэ.</p></div></div>
}

export default App
