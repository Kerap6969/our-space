import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpDown, CalendarDays, Heart, Images,
  Pencil, Plus, Sparkles, Trash2, Upload, X
} from 'lucide-react'
import { supabase } from './supabase'
import './memories.css'

export type MemoryEntry = {
  id: string
  space_id: string
  user_id: string
  title: string
  description: string | null
  image_path: string | null
  memory_date: string
  created_at: string
  updated_at: string
}

export type MemoriesSpaceInfo = {
  id: string
  name: string
  currentDisplayName: string | null
  otherUserId: string | null
  otherDisplayName: string | null
}

type MemoryFilter = 'all' | 'mine' | 'partner' | 'with_photo'
type SortDirection = 'desc' | 'asc'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
])

function isMemoryEntry(value: unknown): value is MemoryEntry {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string'
    && typeof row.space_id === 'string'
    && typeof row.user_id === 'string'
    && typeof row.title === 'string'
    && (row.description === null || typeof row.description === 'string')
    && (row.image_path === null || typeof row.image_path === 'string')
    && typeof row.memory_date === 'string'
    && typeof row.created_at === 'string'
    && typeof row.updated_at === 'string'
}

function mergeMemories(existing: MemoryEntry[], incoming: MemoryEntry[]) {
  const map = new Map(existing.map(item => [item.id, item]))
  incoming.forEach(item => map.set(item.id, item))
  return [...map.values()]
}

function getLocalDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function formatMemoryDate(dateKey: string) {
  const [y, m, d] = dateKey.split('-').map(Number)
  const parsed = new Date(y, (m || 1) - 1, d || 1)
  return parsed.toLocaleDateString('mn-MN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

function formatTimestamp(iso: string) {
  return new Date(iso).toLocaleString('mn-MN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getSafeExtension(file: File) {
  const byMime: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'image/heif': 'heif',
  }
  if (byMime[file.type]) return byMime[file.type]
  const part = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '')
  return part || 'jpg'
}

export function Memories({
  userId,
  spaceInfo,
  spaceLoading,
  spaceError,
  setSection,
}: {
  userId: string
  spaceInfo: MemoriesSpaceInfo | null
  spaceLoading: boolean
  spaceError: string
  setSection: (s: 'home') => void
}) {
  const [memories, setMemories] = useState<MemoryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [filter, setFilter] = useState<MemoryFilter>('all')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({})
  const requestedPathsRef = useRef<Set<string>>(new Set())

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false)
  const [editingMemory, setEditingMemory] = useState<MemoryEntry | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [memoryDate, setMemoryDate] = useState(() => getLocalDateString())
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null)
  const [removeExistingImage, setRemoveExistingImage] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  // Detail modal state
  const [activeMemory, setActiveMemory] = useState<MemoryEntry | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [detailError, setDetailError] = useState('')

  const spaceId = spaceInfo?.id
  const currentName = spaceInfo?.currentDisplayName || 'Таны нэр олдсонгүй'
  const otherName = spaceInfo?.otherDisplayName || 'Хосын мэдээлэл олдсонгүй'

  // Revoke object URLs on preview change/unmount
  useEffect(() => {
    return () => {
      if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl)
    }
  }, [filePreviewUrl])

  // Close active modal on Escape
  useEffect(() => {
    if (!activeMemory && !formOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (formOpen && !saving) {
        closeForm()
      } else if (activeMemory && !deleting) {
        setActiveMemory(null)
        setConfirmDelete(false)
        setDetailError('')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeMemory, formOpen, saving, deleting])

  // Load memories and subscribe to Realtime changes
  useEffect(() => {
    if (!spaceId || !supabase) {
      setMemories([])
      setLoaded(false)
      setLoading(spaceLoading)
      setError(spaceError)
      return
    }

    const db = supabase
    let active = true
    requestedPathsRef.current.clear()
    setSignedUrls({})
    setMemories([])
    setLoaded(false)
    setLoading(true)
    setError('')

    const channel = db
      .channel(`memories-${spaceId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'memories',
        filter: `space_id=eq.${spaceId}`,
      }, payload => {
        if (!active) return
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as Record<string, unknown> | null)?.id
          if (typeof oldId === 'string') {
            setMemories(previous => previous.filter(item => item.id !== oldId))
            setActiveMemory(current => (current?.id === oldId ? null : current))
          }
          return
        }

        const incoming = payload.new
        if (isMemoryEntry(incoming) && incoming.space_id === spaceId) {
          setMemories(previous => mergeMemories(previous, [incoming]))
          setActiveMemory(current => (current?.id === incoming.id ? incoming : current))
        }
      })
      .subscribe(status => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setError('Realtime холболт үүссэнгүй. Supabase Realtime тохиргоог шалгана уу.')
        }
      })

    async function loadMemories() {
      try {
        const { data, error: queryError } = await db
          .from('memories')
          .select('id, space_id, user_id, title, description, image_path, memory_date, created_at, updated_at')
          .eq('space_id', spaceId)
          .order('memory_date', { ascending: false })
          .order('created_at', { ascending: false })

        if (queryError) throw queryError
        if (active) {
          const validRows = (data ?? []).filter(isMemoryEntry)
          setMemories(mergeMemories([], validRows))
          setLoaded(true)
        }
      } catch {
        if (active) {
          setError('Дурсамжуудыг уншиж чадсангүй. Memories migration болон RLS тохиргоог шалгана уу.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    void loadMemories()
    return () => {
      active = false
      void db.removeChannel(channel)
    }
  }, [spaceId, spaceLoading, spaceError])

  // Hydrate private signed URLs for any image_path not yet requested
  useEffect(() => {
    const client = supabase
    if (!client || memories.length === 0) return

    const missingPaths = [
      ...new Set(
        memories
          .map(item => item.image_path)
          .filter((path): path is string => Boolean(path) && !requestedPathsRef.current.has(path!))
      ),
    ]
    if (missingPaths.length === 0) return

    missingPaths.forEach(path => requestedPathsRef.current.add(path))
    let active = true

    async function hydrateUrls() {
      const { data, error: urlError } = await client!.storage
        .from('memories')
        .createSignedUrls(missingPaths, 3600)

      if (urlError || !data || !active) return
      const nextEntries: Record<string, string> = {}
      for (const item of data) {
        if (item.path && item.signedUrl) {
          nextEntries[item.path] = item.signedUrl
        }
      }
      if (Object.keys(nextEntries).length > 0) {
        setSignedUrls(previous => ({ ...previous, ...nextEntries }))
      }
    }

    void hydrateUrls()
    return () => { active = false }
  }, [memories])

  const counts = useMemo(() => {
    let mine = 0
    let partner = 0
    let withPhoto = 0
    for (const item of memories) {
      if (item.user_id === userId) mine += 1
      else partner += 1
      if (item.image_path) withPhoto += 1
    }
    return { all: memories.length, mine, partner, withPhoto }
  }, [memories, userId])

  const visibleMemories = useMemo(() => {
    const filtered = memories.filter(item => {
      if (filter === 'mine') return item.user_id === userId
      if (filter === 'partner') return item.user_id !== userId
      if (filter === 'with_photo') return Boolean(item.image_path)
      return true
    })

    return [...filtered].sort((a, b) => {
      const dateCmp = sortDir === 'desc'
        ? b.memory_date.localeCompare(a.memory_date)
        : a.memory_date.localeCompare(b.memory_date)
      if (dateCmp !== 0) return dateCmp
      return sortDir === 'desc'
        ? b.created_at.localeCompare(a.created_at)
        : a.created_at.localeCompare(b.created_at)
    })
  }, [memories, filter, sortDir, userId])

  function openCreateForm() {
    setEditingMemory(null)
    setTitle('')
    setDescription('')
    setMemoryDate(getLocalDateString())
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl)
    setSelectedFile(null)
    setFilePreviewUrl(null)
    setRemoveExistingImage(false)
    setFormError('')
    setFormOpen(true)
  }

  function openEditForm(memory: MemoryEntry) {
    setActiveMemory(null)
    setConfirmDelete(false)
    setDetailError('')
    setEditingMemory(memory)
    setTitle(memory.title)
    setDescription(memory.description ?? '')
    setMemoryDate(memory.memory_date)
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl)
    setSelectedFile(null)
    setFilePreviewUrl(null)
    setRemoveExistingImage(false)
    setFormError('')
    setFormOpen(true)
  }

  function closeForm() {
    if (saving) return
    setFormOpen(false)
    setEditingMemory(null)
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl)
    setSelectedFile(null)
    setFilePreviewUrl(null)
    setRemoveExistingImage(false)
    setFormError('')
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setFormError('')
    if (!ALLOWED_MIME_TYPES.has(file.type) && !file.type.startsWith('image/')) {
      setFormError('Зөвхөн зураг (JPG, PNG, WEBP, GIF, HEIC) оруулна уу.')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFormError('Зургийн хэмжээ 10MB-аас бага байх ёстой.')
      return
    }

    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl)
    setSelectedFile(file)
    setFilePreviewUrl(URL.createObjectURL(file))
    setRemoveExistingImage(false)
  }

  function clearSelectedOrExistingImage() {
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl)
    setSelectedFile(null)
    setFilePreviewUrl(null)
    if (editingMemory?.image_path) {
      setRemoveExistingImage(true)
    }
  }

  async function handleSubmitMemory(event: React.FormEvent) {
    event.preventDefault()
    if (!supabase || !spaceId || saving) return

    const cleanTitle = title.trim()
    const cleanDescription = description.trim()
    setFormError('')
    setNotice('')

    if (!cleanTitle) {
      setFormError('Дурсамжийн гарчгийг оруулна уу.')
      return
    }
    if (!memoryDate) {
      setFormError('Дурсамж болсон огноог сонгоно уу.')
      return
    }

    setSaving(true)
    let uploadedPath: string | null = null
    const previousPath = editingMemory?.image_path ?? null

    try {
      let nextImagePath: string | null = removeExistingImage ? null : previousPath

      if (selectedFile) {
        const ext = getSafeExtension(selectedFile)
        const targetPath = `${spaceId}/${userId}/${crypto.randomUUID()}.${ext}`
        const { error: uploadError } = await supabase.storage
          .from('memories')
          .upload(targetPath, selectedFile, {
            cacheControl: '3600',
            upsert: false,
            contentType: selectedFile.type || undefined,
          })

        if (uploadError) {
          throw new Error('Зураг upload хийж чадсангүй. Storage bucket болон policy-г шалгана уу.')
        }
        uploadedPath = targetPath
        nextImagePath = targetPath
      }

      if (editingMemory) {
        const { data, error: updateError } = await supabase
          .from('memories')
          .update({
            title: cleanTitle,
            description: cleanDescription.length > 0 ? cleanDescription : null,
            memory_date: memoryDate,
            image_path: nextImagePath,
          })
          .eq('id', editingMemory.id)
          .eq('user_id', userId)
          .select('id, space_id, user_id, title, description, image_path, memory_date, created_at, updated_at')
          .single()

        if (updateError) throw updateError

        if (previousPath && previousPath !== nextImagePath) {
          await supabase.storage.from('memories').remove([previousPath])
        }

        if (isMemoryEntry(data)) {
          setMemories(previous => mergeMemories(previous, [data]))
        }
        setNotice('Дурсамж амжилттай шинэчлэгдлээ ♡')
      } else {
        const { data, error: insertError } = await supabase
          .from('memories')
          .insert({
            space_id: spaceId,
            user_id: userId,
            title: cleanTitle,
            description: cleanDescription.length > 0 ? cleanDescription : null,
            memory_date: memoryDate,
            image_path: nextImagePath,
          })
          .select('id, space_id, user_id, title, description, image_path, memory_date, created_at, updated_at')
          .single()

        if (insertError) throw insertError
        if (isMemoryEntry(data)) {
          setMemories(previous => mergeMemories(previous, [data]))
        }
        setNotice('Шинэ дурсамж хадгалагдлаа ♡')
      }

      setFormOpen(false)
      setEditingMemory(null)
      if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl)
      setSelectedFile(null)
      setFilePreviewUrl(null)
      setRemoveExistingImage(false)
    } catch (err) {
      if (uploadedPath) {
        await supabase.storage.from('memories').remove([uploadedPath])
      }
      setFormError(
        err instanceof Error && err.message.includes('Storage')
          ? err.message
          : 'Дурсамж хадгалж чадсангүй. Эрх болон database migration-аа шалгана уу.'
      )
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteMemory() {
    if (!supabase || !activeMemory || deleting) return
    if (activeMemory.user_id !== userId) return

    setDeleting(true)
    setDetailError('')
    const target = activeMemory

    try {
      const { error: deleteError } = await supabase
        .from('memories')
        .delete()
        .eq('id', target.id)
        .eq('user_id', userId)

      if (deleteError) throw deleteError

      if (target.image_path) {
        await supabase.storage.from('memories').remove([target.image_path])
      }

      setMemories(previous => previous.filter(item => item.id !== target.id))
      setActiveMemory(null)
      setConfirmDelete(false)
      setNotice('Дурсамж устгагдлаа.')
    } catch {
      setDetailError('Дурсамж устгаж чадсангүй. Эрх болон RLS тохиргоог шалгана уу.')
    } finally {
      setDeleting(false)
    }
  }

  function resolveAuthorName(entry: MemoryEntry) {
    return entry.user_id === userId ? currentName : otherName
  }

  const existingEditPreview =
    editingMemory?.image_path && !removeExistingImage
      ? signedUrls[editingMemory.image_path] ?? null
      : null
  const activePreviewUrl = filePreviewUrl ?? existingEditPreview

  return (
    <div className="content memories-content">
      <button className="back-link memories-back" onClick={() => setSection('home')}>
        OUR SPACE / HOME
      </button>

      <section className="memories-hero">
        <div className="memories-hero-main">
          <div className="memories-hero-icon">
            <Images size={22} />
          </div>
          <div>
            <p className="eyebrow">OUR LIFE</p>
            <h1>Memories — Бидний дурсамж</h1>
            <p className="muted memories-subtitle">
              Хамтдаа бүтээсэн нандин мөч, гэрэл зургууд · <span>{currentName} ♡ {otherName}</span>
            </p>
          </div>
        </div>

        <div className="memories-hero-actions">
          <div className="memories-count-pill">
            <Heart size={13} fill={memories.length > 0 ? 'currentColor' : 'none'} />
            <span>{memories.length} дурсамж</span>
          </div>
          <button
            type="button"
            className="primary-btn memories-add-btn"
            onClick={openCreateForm}
            disabled={!spaceId || spaceLoading}
          >
            <Plus size={16} /> Дурсамж нэмэх
          </button>
        </div>
      </section>

      {error && (
        <div className="memories-banner memories-banner-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="memories-banner memories-banner-notice" role="status">
          <Sparkles size={15} />
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Мэдэгдэл хаах">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="memories-toolbar">
        <div className="memories-filters" role="tablist" aria-label="Дурсамжийн шүүлтүүр">
          {([
            { id: 'all', label: 'Бүгд', count: counts.all },
            { id: 'mine', label: 'Миний', count: counts.mine },
            { id: 'partner', label: otherName, count: counts.partner },
            { id: 'with_photo', label: 'Зурагтай', count: counts.withPhoto },
          ] as const).map(tab => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={`memories-filter-tab ${filter === tab.id ? 'active' : ''}`}
              onClick={() => setFilter(tab.id)}
            >
              <span>{tab.label}</span>
              <small>{tab.count}</small>
            </button>
          ))}
        </div>

        <button
          type="button"
          className="memories-sort-btn"
          onClick={() => setSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'))}
        >
          <ArrowUpDown size={14} />
          <span>{sortDir === 'desc' ? 'Шинэ нь эхэндээ' : 'Хуучин нь эхэндээ'}</span>
        </button>
      </div>

      {loading && (
        <div className="memories-state-card" role="status">
          <div className="loader" />
          <p>Дурсамжуудыг ачаалж байна…</p>
        </div>
      )}

      {!loading && !loaded && !spaceLoading && !spaceError && !error && (
        <div className="memories-state-card">
          <p>Shared space-ийн мэдээлэл олдсонгүй.</p>
        </div>
      )}

      {!loading && loaded && memories.length === 0 && (
        <div className="memories-empty-card">
          <div className="memories-empty-icon">
            <Images size={25} />
          </div>
          <h2>Одоогоор дурсамж алга байна</h2>
          <p className="muted">
            Хамтдаа авсан зураг эсвэл мартагдашгүй мөчийнхөө түүхийг энд хадгалж эхлээрэй.
          </p>
          <button
            type="button"
            className="primary-btn"
            onClick={openCreateForm}
            disabled={!spaceId}
          >
            <Plus size={16} /> Эхний дурсамжаа нэмэх
          </button>
        </div>
      )}

      {!loading && loaded && memories.length > 0 && visibleMemories.length === 0 && (
        <div className="memories-state-card">
          <p>Энэ шүүлтүүрт тохирох дурсамж олдсонгүй.</p>
          <button
            type="button"
            className="memories-secondary-btn"
            onClick={() => setFilter('all')}
          >
            Бүх дурсамжийг харах
          </button>
        </div>
      )}

      {!loading && visibleMemories.length > 0 && (
        <div className="memories-grid">
          {visibleMemories.map(memory => {
            const imageUrl = memory.image_path ? signedUrls[memory.image_path] : null
            const isMine = memory.user_id === userId

            return (
              <button
                type="button"
                key={memory.id}
                className={`memory-card ${memory.image_path ? 'has-photo' : 'text-only'}`}
                onClick={() => {
                  setActiveMemory(memory)
                  setConfirmDelete(false)
                  setDetailError('')
                }}
              >
                {memory.image_path ? (
                  <div className="memory-card-media">
                    {imageUrl ? (
                      <img src={imageUrl} alt={memory.title} loading="lazy" />
                    ) : (
                      <div className="memory-media-placeholder">
                        <div className="loader" />
                      </div>
                    )}
                    <span className="memory-date-badge">
                      <CalendarDays size={11} />
                      {formatMemoryDate(memory.memory_date)}
                    </span>
                  </div>
                ) : (
                  <div className="memory-card-topband">
                    <span className="memory-heart-badge">♡</span>
                    <span className="memory-date-badge static">
                      <CalendarDays size={11} />
                      {formatMemoryDate(memory.memory_date)}
                    </span>
                  </div>
                )}

                <div className="memory-card-body">
                  <h3>{memory.title}</h3>
                  {memory.description ? (
                    <p className="memory-card-desc">{memory.description}</p>
                  ) : (
                    <p className="memory-card-desc muted-desc">Тайлбар нэмээгүй дурсамж</p>
                  )}

                  <div className="memory-card-footer">
                    <span className={`memory-author ${isMine ? 'mine' : ''}`}>
                      {resolveAuthorName(memory)}
                    </span>
                    <span className="memory-open-hint">Дэлгэрэнгүй →</span>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Create / Edit Memory Modal */}
      {formOpen && (
        <div
          className="memory-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="memory-form-title"
          onClick={closeForm}
        >
          <div className="memory-form-modal" onClick={event => event.stopPropagation()}>
            <div className="memory-modal-head">
              <div>
                <p className="eyebrow">{editingMemory ? 'EDIT MEMORY' : 'NEW MEMORY'}</p>
                <h2 id="memory-form-title">
                  {editingMemory ? 'Дурсамж засах' : 'Шинэ дурсамж нэмэх'}
                </h2>
              </div>
              <button
                type="button"
                className="memory-close-btn"
                onClick={closeForm}
                aria-label="Хаах"
                disabled={saving}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitMemory} className="memory-form">
              <div className="memory-form-row">
                <label className="memory-field">
                  <span>Дурсамжийн гарчиг</span>
                  <input
                    type="text"
                    value={title}
                    onChange={event => setTitle(event.target.value)}
                    placeholder="Жишээ нь: Анхны хамтын аялал ♡"
                    maxLength={160}
                    required
                    disabled={saving}
                  />
                </label>

                <label className="memory-field date-field">
                  <span>Дурсамж болсон огноо</span>
                  <input
                    type="date"
                    value={memoryDate}
                    onChange={event => setMemoryDate(event.target.value)}
                    required
                    disabled={saving}
                  />
                </label>
              </div>

              <label className="memory-field">
                <span>Тайлбар (заавал биш)</span>
                <textarea
                  rows={4}
                  value={description}
                  onChange={event => setDescription(event.target.value)}
                  placeholder="Тухайн өдрийн гоё дурсамж, мэдрэмжээсээ бичээрэй…"
                  maxLength={5000}
                  disabled={saving}
                />
              </label>

              <div className="memory-field">
                <span>Зураг (заавал биш, 10MB хүртэл)</span>

                {activePreviewUrl ? (
                  <div className="memory-upload-preview">
                    <img src={activePreviewUrl} alt="Урьдчилан харах" />
                    <div className="memory-upload-actions">
                      <label className="memory-upload-replace">
                        <Upload size={14} /> Өөр зураг сонгох
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleFileChange}
                          disabled={saving}
                        />
                      </label>
                      <button
                        type="button"
                        className="memory-upload-remove"
                        onClick={clearSelectedOrExistingImage}
                        disabled={saving}
                      >
                        <Trash2 size={14} /> Зураг хасах
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="memory-upload-dropzone">
                    <Upload size={20} />
                    <strong>Зураг сонгох эсвэл энд дарна уу</strong>
                    <small>JPG, PNG, WEBP, GIF, HEIC · Зураггүй хадгалж бас болно</small>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleFileChange}
                      disabled={saving}
                    />
                  </label>
                )}
              </div>

              {formError && <p className="error" role="alert">{formError}</p>}

              <div className="memory-form-footer">
                <button
                  type="button"
                  className="memories-secondary-btn"
                  onClick={closeForm}
                  disabled={saving}
                >
                  Болих
                </button>
                <button
                  type="submit"
                  className="primary-btn memories-save-btn"
                  disabled={saving || !spaceId}
                >
                  {saving
                    ? 'Хадгалж байна…'
                    : editingMemory
                      ? 'Өөрчлөлт хадгалах'
                      : 'Дурсамж хадгалах'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {activeMemory && (
        <div
          className="memory-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="memory-detail-title"
          onClick={() => {
            if (!deleting) {
              setActiveMemory(null)
              setConfirmDelete(false)
              setDetailError('')
            }
          }}
        >
          <article className="memory-detail-modal" onClick={event => event.stopPropagation()}>
            <button
              type="button"
              className="memory-close-btn detail-close"
              onClick={() => {
                setActiveMemory(null)
                setConfirmDelete(false)
                setDetailError('')
              }}
              aria-label="Хаах"
              disabled={deleting}
            >
              <X size={18} />
            </button>

            {activeMemory.image_path && (
              <div className="memory-detail-media">
                {signedUrls[activeMemory.image_path] ? (
                  <img src={signedUrls[activeMemory.image_path]} alt={activeMemory.title} />
                ) : (
                  <div className="memory-media-placeholder">
                    <div className="loader" />
                  </div>
                )}
              </div>
            )}

            <div className="memory-detail-body">
              <div className="memory-detail-meta">
                <span className="memory-date-badge static">
                  <CalendarDays size={12} />
                  {formatMemoryDate(activeMemory.memory_date)}
                </span>
                <span className="memory-detail-author">
                  Оруулсан: <strong>{resolveAuthorName(activeMemory)}</strong>
                </span>
              </div>

              <h2 id="memory-detail-title">{activeMemory.title}</h2>

              {activeMemory.description ? (
                <p className="memory-detail-desc">{activeMemory.description}</p>
              ) : (
                <p className="memory-detail-desc muted-desc">Энэ дурсамжид тайлбар бичээгүй байна.</p>
              )}

              {detailError && <p className="error" role="alert">{detailError}</p>}

              <footer className="memory-detail-footer">
                <small className="muted">
                  Бүртгэсэн: {formatTimestamp(activeMemory.created_at)}
                </small>

                {activeMemory.user_id === userId && (
                  <div className="memory-detail-actions">
                    {!confirmDelete ? (
                      <>
                        <button
                          type="button"
                          className="memories-secondary-btn"
                          onClick={() => openEditForm(activeMemory)}
                          disabled={deleting}
                        >
                          <Pencil size={14} /> Засах
                        </button>
                        <button
                          type="button"
                          className="memory-delete-btn"
                          onClick={() => setConfirmDelete(true)}
                          disabled={deleting}
                        >
                          <Trash2 size={14} /> Устгах
                        </button>
                      </>
                    ) : (
                      <div className="memory-delete-confirm">
                        <span>Устгах уу?</span>
                        <button
                          type="button"
                          className="memory-delete-btn solid"
                          onClick={() => void handleDeleteMemory()}
                          disabled={deleting}
                        >
                          {deleting ? 'Устгаж байна…' : 'Тийм'}
                        </button>
                        <button
                          type="button"
                          className="memories-secondary-btn"
                          onClick={() => setConfirmDelete(false)}
                          disabled={deleting}
                        >
                          Үгүй
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </footer>
            </div>
          </article>
        </div>
      )}
    </div>
  )
}
