import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import type {
  AgentStatus,
  SyncthingFolder, SyncthingStatus,
} from '../types'

export function isTauri() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** Masks credentials that could appear in error text (e.g. a `?password=` query parameter). */
export function redactSecrets(text: string) {
  return text.replace(/(password|apikey|api_key|access_token|token)=([^&\s)"']+)/gi, '$1=***')
}

/** Told about each native command once it finishes (the activity log, core/activity.ts): its name,
 *  how long it took, and the error if it failed. Never its arguments. */
export const commandWatch: { done?: (command: string, ms: number, error?: string) => void } = {}

async function invokeSafe<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isTauri()) return null
  const started = performance.now()
  try {
    const result = await invoke<T>(command, args)
    commandWatch.done?.(command, performance.now() - started)
    return result
  } catch (error) {
    // Defense in depth: native commands strip URLs from network errors, but never surface a secret.
    const safe = typeof error === 'string' ? redactSecrets(error) : error instanceof Error ? new Error(redactSecrets(error.message)) : error
    commandWatch.done?.(command, performance.now() - started, safe instanceof Error ? safe.message : String(safe))
    throw safe
  }
}

export async function probeTcp(host: string, port: number): Promise<boolean> {
  const result = await invokeSafe<boolean>('probe_tcp', { host, port })
  return result ?? false
}

export async function fetchAgent(url: string, token = ''): Promise<AgentStatus> {
  // Native first: WebView2 blocks page fetches to LAN addresses ("Failed to fetch").
  if (isTauri()) {
    try {
      return (await invoke<AgentStatus>('agent_status', { url, token }))
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/status`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      cache: 'no-store',
    })
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` }
    return await response.json() as AgentStatus
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Agent unavailable' }
  }
}

export async function openExternal(url: string) {
  if (isTauri()) await invokeSafe('open_external', { target: url })
  else window.open(url, '_blank', 'noopener,noreferrer')
}

export async function openPath(path: string) {
  if (!path) return
  if (isTauri()) await invokeSafe('open_path', { path })
}

export type ContactSaveRequest = {
  personId: string
  firstName: string
  lastName: string
  phonesAdd: string[]
  phonesRemove: string[]
  emailsAdd: string[]
  emailsRemove: string[]
}

/** Saves a contact edit in the Mac's Contacts app (directly on the Mac, via the paired Mac elsewhere). Returns the person id. */
export async function contactsSave(request: ContactSaveRequest): Promise<string> {
  const id = await invokeSafe<string>('contacts_save', { request })
  if (id === null) throw new Error('Editing contacts requires the BridgeDeck app.')
  return id
}

/** Desktop notification (new iMessages). */
export async function desktopNotify(title: string, body: string): Promise<void> {
  await invokeSafe('desktop_notify', { title, body })
}

export async function pickTransferPaths(directory = false): Promise<string[]> {
  if (!isTauri()) return []
  const picked = await open({ multiple: !directory, directory })
  if (!picked) return []
  return Array.isArray(picked) ? picked : [picked]
}


export async function loadNativeConfig(): Promise<string | null> {
  return invokeSafe<string | null>('load_app_config')
}

export async function saveNativeConfig(raw: string): Promise<void> {
  await invokeSafe('save_app_config', { raw })
}

/** Apps older BridgeDeck versions needed (RustDesk, BlueBubbles) that are still installed or running. */
export type LegacyApp = { name: string; replacedBy: string; running: boolean; startsAtLogin: boolean; installed: boolean; systemService: boolean }
export const legacyApps = () => native<LegacyApp[]>('legacy_apps')
export const legacyAppsStop = () => native<LegacyApp[]>('legacy_apps_stop')

/** Remote control: this computer as host. */
export type RemoteHostStatus = { supported: boolean; settings: { allow: boolean; askFirst: boolean }; sessions: Array<{ id: string; peerId: string; peerName: string; since: number }> }
export const remoteHostStatus = () => native<RemoteHostStatus>('remote_host_status')
export const remoteHostSettings = (allow: boolean, askFirst: boolean, askPeers: string[]) => native<RemoteHostStatus>('remote_host_settings', { allow, askFirst, askPeers })
export type ClipboardStatus = {
  enabled: boolean
  available: boolean
  last: { direction: 'sent' | 'received'; peers: string[]; kind: 'text' | 'image'; summary: string; at: number } | null
  errors: string[]
}
export type TrayPeer = { id: string; name: string; canControl: boolean; canReceive: boolean }
export const trayUpdate = (peers: TrayPeer[], clipboard: boolean) => native<void>('tray_update', { peers, clipboard })
export const sendFilesPending = () => native<string[]>('send_files_pending')
export const sendToIntegration = (enabled: boolean) => native<{ kind: 'send-to' | 'open-with' | ''; installed: boolean }>('send_to_integration', { enabled })
export type Permissions = { screenRecording: boolean | null; accessibility: boolean | null }
export const healthPermissions = () => native<Permissions>('health_permissions')
export const openPrivacySettings = (pane: 'screen' | 'accessibility' | 'files' | 'automation') => native<void>('open_privacy_settings', { pane })
export type MimirStatus = { phase: 'stopped' | 'setup' | 'starting' | 'running' | 'failed'; detail: string; url: string | null; log: string[]; available: boolean }
export const mimirStatus = () => native<MimirStatus>('mimir_status')
export const mimirStart = () => native<MimirStatus>('mimir_start')
export const mimirStop = () => native<MimirStatus>('mimir_stop')
/** The window's answer to Mimir's "plan my week" (bridgelink/mimir_api.rs /mimir/study/plan/make). */
export const mimirPlanDone = (result: Record<string, unknown>) => native<void>('mimir_plan_done', { result })
/** One of Mimir's settings channels (CONTROL_CHANNELS in mimir/src/main/server.ts), while it runs. */
export const mimirControl = <T,>(channel: string, args: unknown[] = []) => native<T>('mimir_control', { channel, args })
export const diagnosticsReport = () => native<string>('diagnostics_report')
/** "Report a problem" (diagnostics.rs problem_report): saved in Downloads; its path and text. */
export const problemReport = (what: string, tabs: string) => native<{ path: string; text: string }>('problem_report', { what, tabs })
export const notificationSettings = (ai: boolean) => native<void>('notification_settings', { ai })
export const clipboardStatus = () => native<ClipboardStatus>('clipboard_status')
export const clipboardSettings = (enabled: boolean) => native<ClipboardStatus>('clipboard_settings', { enabled })
export const remoteHostStop = () => native<RemoteHostStatus>('remote_host_stop')
/** Remote control: viewing a paired device. Frames and events arrive on `channel` (see remote/viewer.rs). */
export const remoteConnect = (peer: string, monitor: number, maxWidth: number, quality: number, onEvent: unknown, media: { codecs?: string[]; audio?: boolean } = {}) =>
  native<string>('remote_connect', { peer, monitor, maxWidth, quality, onEvent, codecs: media.codecs ?? [], audio: media.audio ?? false })
export const remoteFrameDrawn = (session: string) => native<void>('remote_frame_drawn', { session })
export const remoteInput = (session: string, events: unknown[]) => native<void>('remote_input', { session, events })
export const remoteSettings = (session: string, changes: { monitor?: number; maxWidth?: number; quality?: number; audio?: boolean; codec?: 'h264' | 'tiles' }) =>
  native<void>('remote_settings', { session, monitor: changes.monitor ?? null, maxWidth: changes.maxWidth ?? null, quality: changes.quality ?? null, audio: changes.audio ?? null, codec: changes.codec ?? null })
export const remoteDisconnect = (session: string) => native<void>('remote_disconnect', { session })

/** Messages, read by BridgeDeck on the Mac. `peer`: the paired Mac's instance id, or null on the Mac itself. */
export const imessage = <T>(peer: string | null, op: Record<string, unknown>) => native<T>('imessage', { peer, op })
/** An attachment as a `data:` URL (HEIC photos arrive as JPEG). */
/** The paired Mac pushing new messages to this computer, if any (src-tauri/src/imessage/watch.rs). */
export const imessagePushStatus = () => native<string | null>('imessage_push_status')
export const imessageAttachment = (peer: string | null, guid: string) => native<string>('imessage_attachment', { peer, guid })
export const imessageSendFile = (peer: string | null, chat: string, path: string) => native<void>('imessage_send_file', { peer, chat, path })

export async function syncthingStatus(baseUrl: string, apiKey: string): Promise<SyncthingStatus> {
  const result = await invokeSafe<SyncthingStatus>('syncthing_status', { baseUrl, apiKey })
  return result ?? { ok: false, error: 'Native Syncthing integration requires the Tauri app.' }
}

export async function syncthingFolders(baseUrl: string, apiKey: string): Promise<SyncthingFolder[]> {
  return (await invokeSafe<SyncthingFolder[]>('syncthing_folders', { baseUrl, apiKey })) ?? []
}

export async function localSendReceiverStatus(): Promise<import('../types').LocalSendReceiverStatus> {
  const result = await invokeSafe<import('../types').LocalSendReceiverStatus>('localsend_receiver_status')
  return result ?? { running: false, alias: 'BridgeDeck', port: 53317, destination: '', recent: [], devices: [], detail: 'Native receive requires the Tauri app.' }
}

export async function sourceUpdateStatus(): Promise<import('../types').SourceUpdateStatus | null> {
  return invokeSafe<import('../types').SourceUpdateStatus>('source_update_status')
}

/** Hosts (paired BridgeLink computers) whose incoming LocalSend transfers are accepted automatically. */
export async function localSendSetTrustedHosts(hosts: string[]): Promise<void> {
  await invokeSafe('localsend_set_trusted_hosts', { hosts })
}

export async function localSendReceiverStart(settings: { alias: string; destination: string; port: number; pin: string; autoAccept: boolean }): Promise<import('../types').LocalSendReceiverStatus> {
  const result = await invokeSafe<import('../types').LocalSendReceiverStatus>('localsend_receiver_start', settings)
  if (!result) throw new Error('Native receive requires the Tauri app.')
  return result
}

export async function localSendReceiverStop(): Promise<import('../types').LocalSendReceiverStatus> {
  const result = await invokeSafe<import('../types').LocalSendReceiverStatus>('localsend_receiver_stop')
  if (!result) throw new Error('Native receive requires the Tauri app.')
  return result
}

export async function localSendAccept(sessionId: string): Promise<import('../types').LocalSendReceiverStatus> {
  const result = await invokeSafe<import('../types').LocalSendReceiverStatus>('localsend_accept', { sessionId })
  if (!result) throw new Error('Native receive requires the Tauri app.')
  return result
}

export async function localSendDecline(sessionId: string): Promise<import('../types').LocalSendReceiverStatus> {
  const result = await invokeSafe<import('../types').LocalSendReceiverStatus>('localsend_decline', { sessionId })
  if (!result) throw new Error('Native receive requires the Tauri app.')
  return result
}

export async function localSendNativeSend(target: string, paths: string[], pin = ''): Promise<import('../types').LocalSendTransferResult> {
  const result = await invokeSafe<import('../types').LocalSendTransferResult>('localsend_send_native', { target, paths, pin })
  if (!result) throw new Error('Native LocalSend transfer requires the Tauri app.')
  return result
}

export async function bridgeLinkStart(displayName: string, apiPort: number, localsendPort: number, syncthingId = ''): Promise<import('../types').BridgeLinkStatus> {
  const result = await invokeSafe<import('../types').BridgeLinkStatus>('bridgelink_start', { displayName, apiPort, localsendPort, syncthingId })
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function bridgeLinkStop(): Promise<import('../types').BridgeLinkStatus> {
  const result = await invokeSafe<import('../types').BridgeLinkStatus>('bridgelink_stop')
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function bridgeLinkStatus(): Promise<import('../types').BridgeLinkStatus> {
  const result = await invokeSafe<import('../types').BridgeLinkStatus>('bridgelink_status')
  return result ?? { running: false, instanceId: '', displayName: 'BridgeDeck', platform: '', apiPort: 41416, discovered: [], pending: [], paired: [], detail: 'Automatic pairing requires the native BridgeDeck app.' }
}

export async function bridgeLinkRequestPair(peerInstanceId: string): Promise<import('../types').BridgeLinkStatus> {
  const result = await invokeSafe<import('../types').BridgeLinkStatus>('bridgelink_request_pair', { peerInstanceId })
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function bridgeLinkPollPair(): Promise<import('../types').BridgeLinkPairResult> {
  const result = await invokeSafe<import('../types').BridgeLinkPairResult>('bridgelink_poll_pair')
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function bridgeLinkApprove(requestId: string): Promise<import('../types').BridgeLinkPairResult> {
  const result = await invokeSafe<import('../types').BridgeLinkPairResult>('bridgelink_approve', { requestId })
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function bridgeLinkDecline(requestId: string): Promise<import('../types').BridgeLinkStatus> {
  const result = await invokeSafe<import('../types').BridgeLinkStatus>('bridgelink_decline', { requestId })
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function bridgeLinkForget(instanceId: string): Promise<import('../types').BridgeLinkStatus> {
  const result = await invokeSafe<import('../types').BridgeLinkStatus>('bridgelink_forget', { instanceId })
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function bridgeLinkAiMessages(since = 0): Promise<import('../types').AiRelayMessage[]> {
  return (await invokeSafe<import('../types').AiRelayMessage[]>('bridgelink_ai_messages', { since })) ?? []
}

export async function bridgeLinkAiSend(author: string, body: string, options: { channel?: string; to?: string[]; room?: string } = {}): Promise<import('../types').AiRelayMessage> {
  const result = await invokeSafe<import('../types').AiRelayMessage>('bridgelink_ai_send', { author, body, channel: options.channel ?? null, to: options.to ?? [], room: options.room ?? null })
  if (!result) throw new Error('The AI relay requires native desktop mode.')
  return result
}

/** A native command that has no browser fallback. */
async function native<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return (await invokeSafe<T>(command, args)) as T
}
export async function aiWorkspace(): Promise<import('../types').AiWorkspace> {
  return (await invokeSafe<import('../types').AiWorkspace>('ai_workspace')) ?? { agents: [], rooms: [], claims: [] }
}
export const aiRoomCreate = (title: string, participants: string[] = []) => native<import('../types').AiRoom>('ai_room_create', { title, participants })
export const aiRoomUpdate = (room: string, changes: { title?: string; status?: string; participants?: string[] }) =>
  native<import('../types').AiRoom>('ai_room_update', { room, title: changes.title ?? null, status: changes.status ?? null, participants: changes.participants ?? null })
export const aiRoomRemove = (room: string) => native<boolean>('ai_room_remove', { room })
export const aiTaskAdd = (room: string, title: string, assignee?: string) => native<import('../types').AiTask>('ai_task_add', { room, title, assignee: assignee ?? null })
/** `assignee: ''` unassigns. */
export const aiTaskUpdate = (room: string, task: string, changes: { status?: string; assignee?: string; title?: string }) =>
  native<import('../types').AiTask>('ai_task_update', { room, task, status: changes.status ?? null, assignee: changes.assignee ?? null, title: changes.title ?? null })
export const aiClaimRelease = (path: string) => native<void>('ai_claim_release', { path })

export async function bridgeLinkAiTokenPath(): Promise<string> {
  return (await invokeSafe<string>('bridgelink_ai_token_path')) ?? ''
}

/** This computer's person compared the codes of the pairing it started: `true` = they match. */
export async function bridgeLinkConfirmPair(confirm: boolean): Promise<import('../types').BridgeLinkStatus> {
  const result = await invokeSafe<import('../types').BridgeLinkStatus>('bridgelink_confirm_pair', { confirm })
  if (!result) throw new Error('Pairing requires the native BridgeDeck app.')
  return result
}

/** A paired device's live status over the encrypted link (same shape as a local /status). */
export async function bridgeLinkPeerStatus(instanceId: string): Promise<import('../types').AgentStatus> {
  return (await invokeSafe<import('../types').AgentStatus>('bridgelink_peer_status', { instanceId })) ?? { ok: false, error: 'Requires the native BridgeDeck app' }
}

/** Asks a device paired with BridgeDeck 0.8 or older to update itself (its user approves there). */
export async function bridgeLinkLegacyUpgrade(instanceId: string, fromVersion: string): Promise<void> {
  await invokeSafe('bridgelink_legacy_upgrade', { instanceId, request: { mode: 'git', fileName: '', sha256: '', fromVersion } })
}

export const bridgeLinkWake = (instanceId: string) => native<string>('bridgelink_wake', { instanceId })

export async function bridgeLinkRefreshPeer(instanceId: string): Promise<import('../types').BridgeLinkPairResult> {
  const result = await invokeSafe<import('../types').BridgeLinkPairResult>('bridgelink_refresh_peer', { instanceId })
  if (!result) throw new Error('Automatic pairing requires the native BridgeDeck app.')
  return result
}

export async function syncthingSetupPeer(settings: { baseUrl: string; apiKey: string; peerDeviceId: string; peerName: string; folderId: string; folderLabel: string; folderPath: string; peerHost?: string }): Promise<import('../types').SyncthingAutoSetupResult> {
  const result = await invokeSafe<import('../types').SyncthingAutoSetupResult>('syncthing_setup_peer', settings)
  if (!result) throw new Error('Automatic Syncthing setup requires the native BridgeDeck app.')
  return result
}

// ---- Built-in Syncthing (src-tauri/src/sync_sidecar.rs, sync_conflicts.rs) ----

const noSidecar: import('../types').SyncSidecarStatus = { available: false, running: false, baseUrl: '', apiKey: '', home: '', detail: 'Requires the native BridgeDeck app' }

export async function syncSidecarStatus() {
  return (await invokeSafe<import('../types').SyncSidecarStatus>('sync_sidecar_status')) ?? noSidecar
}

export async function syncSidecarStart() {
  return (await invokeSafe<import('../types').SyncSidecarStatus>('sync_sidecar_start')) ?? noSidecar
}

export async function syncSidecarStop() {
  return (await invokeSafe<import('../types').SyncSidecarStatus>('sync_sidecar_stop')) ?? noSidecar
}

/** Moves a separately installed Syncthing (identity, folders, database) into BridgeDeck. */
export async function syncSidecarAdopt(source: string, baseUrl: string, apiKey: string) {
  return (await invokeSafe<import('../types').SyncSidecarStatus>('sync_sidecar_adopt', { source, baseUrl, apiKey })) ?? noSidecar
}

/** Any Syncthing REST call on this computer. */
export async function syncthingRequest<T = unknown>(baseUrl: string, apiKey: string, method: string, path: string, body?: unknown): Promise<T> {
  return (await invokeSafe<T>('syncthing_request', { baseUrl, apiKey, method, path, body: body ?? null })) as T
}

export async function syncConflicts(folderPath: string) {
  return (await invokeSafe<import('../types').SyncConflict[]>('sync_conflicts', { folderPath })) ?? []
}

/** keep: 'current' trashes the conflict copy; 'conflict' puts it in place and trashes the current file. */
export async function syncResolveConflict(folderPath: string, conflictPath: string, keep: 'current' | 'conflict') {
  await invokeSafe('sync_resolve_conflict', { folderPath, conflictPath, keep })
}

// ---- Upgrading this computer or a paired one (src-tauri/src/upgrade.rs) ----

export type UpgradeStatus = { state: 'idle' | 'running' | 'succeeded' | 'failed' | string; stage: string; message: string; mode: string; requestedBy: string; fromVersion: string; updatedAt: number }
export type UpgradeInfo = { version: string; sourceDir: string; sourceAvailable: boolean; gitReady: boolean; status: UpgradeStatus; logTail: string[]; signing: 'ready' | 'missing' | null }
export type SourceBundle = { path: string; fileName: string; sha256: string; bytes: number }
export type UpgradeRequest = { mode: 'git' | 'source'; fileName?: string; sha256?: string; fromVersion?: string }

/** macOS: creates the local signing certificate so permissions stay after updates (asks for the password once). */
export const upgradeSetupSigning = () => native<string>('upgrade_setup_signing')

export async function upgradeInfo(): Promise<UpgradeInfo | null> {
  return invokeSafe<UpgradeInfo>('upgrade_info')
}

/** Pull the latest main from GitHub and rebuild this computer's BridgeDeck. */
/** A ready-built release on GitHub (src-tauri/src/upgrade.rs). */
export type Release = { version: string; name: string; notes: string; published: string; installable: boolean }
export type UpdateCheck = { git: boolean; behind: number; upstream: string; latest: string; release?: Release | null; version?: string }
/** Installs the latest ready-built release from GitHub: download, checksum, replace, restart (no rebuild). */
export const upgradeRelease = () => native<void>('upgrade_release')
export const upgradeCheck = () => native<UpdateCheck>('upgrade_check')

export async function upgradeSelf(): Promise<void> {
  await invokeSafe('upgrade_self')
}

export async function upgradeCreateBundle(): Promise<SourceBundle> {
  const bundle = await invokeSafe<SourceBundle>('upgrade_create_bundle')
  if (!bundle) throw new Error('Upgrades need the BridgeDeck app.')
  return bundle
}

/** Resolves once the user on that computer allowed the upgrade (rejects if denied or not possible). */
export async function upgradeRequestPeer(instanceId: string, request: UpgradeRequest): Promise<void> {
  await invokeSafe('upgrade_request_peer', { instanceId, request: { fileName: '', sha256: '', fromVersion: '', ...request } })
}

export async function upgradePeerStatus(instanceId: string): Promise<{ ok: boolean; version?: string; status?: UpgradeStatus; error?: string } | null> {
  return invokeSafe('upgrade_peer_status', { instanceId })
}
/** Notes and checklists (src-tauri/src/bridgelink/notes.rs), kept on every paired computer. */
export type NoteBlockKind = 'p' | 'h1' | 'h2' | 'h3' | 'li' | 'ol' | 'todo' | 'quote' | 'code' | 'drawing' | 'graph' | 'python' | 'calc' | 'spice' | 'locked' | 'ink' | 'image'
export type NoteBlock = { id: string; kind: NoteBlockKind; text: string; checked: boolean; indent?: number; due: number | null; pos: string; updated: number; by: string; deleted: boolean }
export type Note = { id: string; title: string; folder: string; pinned: boolean; mimir?: boolean; kind: 'note' | 'list'; created: number; titleUpdated: number; metaUpdated: number; deleted: boolean; blocks: NoteBlock[]; seq: number }
export type NotePatch = { id: string; title?: string; folder?: string; pinned?: boolean; mimir?: boolean; kind?: 'note' | 'list'; blocks?: NoteBlock[]; removed?: string[] }
export const notesList = () => native<Note[]>('notes_list')
export const notesCreate = (kind: 'note' | 'list', folder: string) => native<Note>('notes_create', { kind, folder })
export const notesSave = (patch: NotePatch) => native<Note>('notes_save', { patch })
export const notesDelete = (id: string) => native<boolean>('notes_delete', { id })
/** Calendar events (src-tauri/src/bridgelink/calendar.rs), kept on every paired computer. */
export type CalRepeat = { freq: 'daily' | 'weekly' | 'monthly' | 'yearly'; interval: number; days: number[]; until: number | null; count: number | null }
export type CalEvent = { id: string; title: string; start: number; end: number; allDay: boolean; location: string; notes: string; color: string; repeat: CalRepeat | null; skip: number[]; reminder: number | null; updated: number; by: string; deleted: boolean; seq: number }
export type AppleItem = { id: string; kind: 'event' | 'reminder'; title: string; start: number; end: number; allDay: boolean; calendar: string; location: string; from: string }
export const calendarList = () => native<CalEvent[]>('calendar_list')
export const calendarSave = (event: CalEvent) => native<CalEvent>('calendar_save', { event })
export const calendarDelete = (id: string) => native<boolean>('calendar_delete', { id })
export const calendarImport = (events: CalEvent[]) => native<number>('calendar_import', { events })
export const calendarReadIcs = (path: string) => native<string>('calendar_read_ics', { path })
export const calendarWriteIcs = (path: string, contents: string) => native<void>('calendar_write_ics', { path, contents })
export const calendarApple = (from: number, to: number) => native<{ items: AppleItem[]; errors: string[] }>('calendar_apple', { from, to })
export const calendarAppleShare = (share?: boolean) => native<boolean>('calendar_apple_share', { share: share ?? null })
/** Asks where to save or which file to open for a calendar export or import. */
export async function pickIcsFile(mode: 'open' | 'save', defaultPath = 'BridgeDeck.ics'): Promise<string | null> {
  if (!isTauri()) return null
  const filters = [{ name: 'Calendar', extensions: ['ics'] }]
  if (mode === 'save') return (await save({ defaultPath, filters })) ?? null
  const picked = await open({ multiple: false, filters })
  return typeof picked === 'string' ? picked : null
}
/** Files between paired computers over BridgeLink (src-tauri/src/transfer.rs). */
export type TransferStatus = {
  id: string; direction: 'send' | 'receive'; peerId: string; peerName: string; files: number; names: string[]
  totalBytes: number; doneBytes: number; state: 'connecting' | 'sending' | 'receiving' | 'retrying' | 'done' | 'failed' | 'cancelled'
  error: string | null; startedAt: number; finishedAt: number | null; folder: string | null; rate: number; canResume: boolean
}
export const transferSend = (peer: string, paths: string[]) => native<string>('transfer_send', { peer, paths })
export const transfersList = () => native<TransferStatus[]>('transfers_list')
export const transferCancel = (id: string) => native<void>('transfer_cancel', { id })
export const transferResume = (id: string) => native<string>('transfer_resume', { id })
export const transfersClear = () => native<void>('transfers_clear')
export const OLD_PEER_ERROR = 'needs a newer BridgeDeck to receive files this way'
/** Notes kept as Markdown files too (src-tauri/src/bridgelink/vault.rs). */
export type VaultStatus = { enabled: boolean; path: string; files: number; error: string | null }
export const vaultSettings = (enabled?: boolean, path?: string) => native<VaultStatus>('vault_settings', { enabled: enabled ?? null, path: path ?? null })
/** The Study library (src-tauri/src/study.rs): course folders with textbooks, in the synced folder. */
export type StudyBook = { file: string; title: string; kind: 'pdf' | 'epub' | 'pptx' | 'ppt' | 'key' | 'odp' | 'jpg' | 'jpeg' | 'png' | 'heic' | 'webp'; bytes: number; indexed: boolean }
/** A course's catalog code and title, and the Canvas course it's linked to (`.course.json`). */
export type CourseInfo = { code: string; title: string; canvasId: string; canvasCode: string; /** Weekly class times (study/schedule.ts). */ meetings?: unknown; /** Grade categories and scores (study/grades.ts). */ grading?: unknown; /** Files grouped into bigger books (study/collections.ts). */ collections?: unknown; /** One-off class changes (study/schedule.ts). */ classChanges?: unknown; /** Office hours and contacts (study/CoursePeople.tsx). */ people?: unknown; /** Chapter starts set by hand, by file (study/chapters.ts). */ chapters?: unknown; /** 'none', 'hints' (default) or 'full': how much AI help this course allows (core/exam.ts). */ aiPolicy?: unknown; /** Where homework sections and the answers are in the books (study/sections.ts). */ sectionPages?: unknown; /** true when the class may be recorded (off unless turned on; study/LectureCard.tsx). */ recording?: unknown; /** Words the course uses, and "heard => written" fixes, for transcripts (study/lecture.ts). */ words?: unknown; /** "misread=>right" fixes made by hand to photos of handwriting (study/handwriting.ts). */ handwriting?: unknown }
export type StudyCourse = { name: string; books: StudyBook[]; archived: boolean; info: CourseInfo }
export type StudyLibrary = { root: string; courses: StudyCourse[] }
export const studyLibrary = (shared: string) => native<StudyLibrary>('study_library', { shared })
export const studyAddCourse = (name: string) => native<void>('study_add_course', { name })
export const studyAddBooks = (course: string, paths: string[]) => native<StudyBook[]>('study_add_books', { course, paths })
/** Saves a PDF made here (stitched pages) in a course; returns the file name it got. The bytes go as
 *  the request body, not JSON. */
/** Writes a PDF where the person chose (a book, chapter or pages to download). */
export async function studyDownloadPdf(path: string, bytes: Uint8Array): Promise<void> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  await invoke('study_download_pdf', bytes, { headers: { 'x-path': encodeURIComponent(path) } })
}
export async function pickPdfSaveTo(name: string): Promise<string | null> {
  if (!isTauri()) return null
  return (await save({ defaultPath: `${name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Book'}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] })) ?? null
}
export async function studySavePdf(course: string, name: string, bytes: Uint8Array): Promise<string> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return invoke<string>('study_save_pdf', bytes, { headers: { 'x-course': encodeURIComponent(course), 'x-name': encodeURIComponent(name) } })
}
/** Saves a picture for flashcards in `<course>/Cards/` and returns its file name (study.rs). */
export async function studySaveCardPicture(course: string, name: string, bytes: Uint8Array): Promise<string> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return invoke<string>('study_save_card_picture', bytes, { headers: { 'x-course': encodeURIComponent(course), 'x-name': encodeURIComponent(name) } })
}
/** Builds sample Anki decks in both formats and reads them back (Settings → About → Check new features). */
export const ankiSelftest = () => native<string>('anki_selftest')
/** An Anki deck (.apkg) read for a course (anki.rs): its notes, cards and reviews; the pictures it
 *  uses are saved with the course's card pictures. */
export async function ankiRead(course: string, bytes: Uint8Array): Promise<import('../features/study/deckio').AnkiDeck> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return invoke('anki_read', bytes, { headers: { 'x-course': encodeURIComponent(course) } })
}
export async function studySavePhoto(course: string, name: string, bytes: Uint8Array): Promise<string> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return invoke<string>('study_save_photo', bytes, { headers: { 'x-course': encodeURIComponent(course), 'x-name': encodeURIComponent(name) } })
}
/** A course's HEIC photo turned into a JPEG in its place; returns the JPEG's name (heic.rs). */
export const studyConvertHeic = (course: string, file: string) => native<string>('study_convert_heic', { course, file })
/** Apple Vision's reading of a course photo, line by line (Mac only; study/handwriting_mac.rs). */
/** The page's corners in a course photo, as fractions from the top-left (Mac: Vision's document detection). */
export const handwritingPageCorners = (course: string, file: string) => native<Array<{ x: number; y: number }> | null>('handwriting_page_corners', { course, file })
export const handwritingVision = (course: string, file: string, words: string[]) => native<Array<{ text: string; confidence: number }>>('handwriting_vision', { course, file, words })
/** Typst source typeset into a PDF (base64); Typst is downloaded the first time (typst_export.rs). */
export const typstPdf = (source: string) => native<string>('typst_pdf', { source })
export const studySaveCsv = (course: string, name: string, text: string) => native<string>('study_save_csv', { course, name, text })
/** Lecture recordings in a course's Lectures folder, with their transcripts (study_lectures.rs). */
export type LectureSidecar = { segments?: Array<{ start: number; end: number; text: string }>; markers?: Array<{ t: number; note?: string }>; photos?: Array<{ t: number; file: string }>; started?: number; note?: string; summary?: string }
export type LectureFile = { file: string; bytes: number; modified: number; sidecar: LectureSidecar | null }
export const studyLectures = (course: string) => native<LectureFile[]>('study_lectures', { courseName: course })
export const studyImportLecture = (course: string, path: string) => native<string>('study_import_lecture', { courseName: course, path })
/** Lectures from a link (lecture_fetch.rs): yt-dlp, installed here when needed. */
export const lectureToolStatus = () => native<{ path: string | null; version: string }>('lecture_tool_status')
export const lectureToolInstall = () => native<string>('lecture_tool_install')
export const lectureFetch = (course: string, url: string, browser: string | null) => native<string>('lecture_fetch', { courseName: course, url, browser })
export const studyLectureGet = (course: string, file: string) => native<LectureSidecar | null>('study_lecture_get', { courseName: course, file })
export const studyLecturePut = (course: string, file: string, data: LectureSidecar) => native<void>('study_lecture_put', { courseName: course, file, data })
export async function studySaveLecture(course: string, name: string, bytes: Uint8Array): Promise<string> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return invoke<string>('study_save_lecture', bytes, { headers: { 'x-course': encodeURIComponent(course), 'x-name': encodeURIComponent(name) } })
}
export const studyArchiveCourse = (name: string, archived: boolean) => native<void>('study_archive_course', { name, archived })
/** Changes some of a course's settings; the rest stay as they are in the file now (so a change here
 *  doesn't undo one just synced from the other computer). null removes a setting. */
export const studyPatchCourseInfo = (name: string, patch: Partial<CourseInfo> & Record<string, unknown>) => native<void>('study_patch_course_info', { name, patch })
/** Study-wide state beside the courses: the semester's dates ("term"), homework progress ("problems"). */
/** Study state each computer writes in its own file and reading merges (src-tauri/src/study_state.rs):
 *  entry id to value. In `studyStateSet`, null removes an entry. */
export type StudyStateKey = 'term' | 'problems' | 'reading' | 'canvasDone' | 'exam' | 'inbox' | 'ratings' | 'mistakes' | 'timetable'
/** The flashcard review log (Study/.state/reviews) and FSRS weights fitted to it (study_reviews.rs). */
export type ReviewEntry = { card: string; at: number; grade: number; ms: number }
export const studyReviewLog = (review: ReviewEntry) => native<void>('study_review_log', { review })
export const studyReviewHistory = () => native<ReviewEntry[]>('study_review_history')
export const studyFsrsTune = () => native<{ weights: number[]; reviews: number; cards: number }>('study_fsrs_tune')
export const studyStateGet = (key: StudyStateKey) => native<Record<string, unknown>>('study_state_get', { key })
export const studyStateSet = (key: StudyStateKey, changes: Record<string, unknown>) => native<void>('study_state_put', { key, changes })
/** The newest copy of what Canvas sent, from either computer (study_state.rs), and keeping this one's. */
export const studyCanvasGet = () => native<unknown>('study_canvas_get')
export const studyCanvasPut = (data: unknown) => native<void>('study_canvas_put', { data })
export const studyPlanRead = () => native<string>('study_plan_read')
export const studyPlanWrite = (text: string) => native<void>('study_plan_write', { text })
export const studyDeleteCourse = (name: string) => native<void>('study_delete_course', { name })
export const studyRemoveBook = (course: string, file: string) => native<void>('study_remove_book', { course, file })
/** Renames books in a course: [old, new] pairs in, the [old, new] names used out (a taken name gets " (2)"). */
export const studyRenameBooks = (course: string, renames: Array<[string, string]>) => native<Array<[string, string]>>('study_rename_books', { course, renames })
export const studySaveIndex = (course: string, file: string, bytes: number, pages: string[]) => native<void>('study_save_index', { course, file, bytes, pages })
export type StudyHit = { course: string; book: string; file: string; page: number; snippet: string; score: number; /** A book page, a minute of a lecture (`t`: seconds), or a course note (`file`: its id). */ kind?: 'book' | 'lecture' | 'note'; t?: number }
export const studySearch = (query: string, course?: string) => native<StudyHit[]>('study_search', { query, course: course ?? null })
/** Makes the PDF the reader shows for a presentation (src-tauri/src/study_slides.rs); the first time takes a few seconds. */
export const studySlidesPdf = (course: string, file: string) => native<void>('study_slides_pdf', { course, file })
/** Projects (src-tauri/src/projects.rs): one synced folder per project. */
export type ProjectInfo = { name: string; files: number; bytes: number; modified: number }
export type ProjectList = { root: string; projects: ProjectInfo[]; mimirOld: string[]; mimirOldPath: string }
export type ProjectFile = { path: string; bytes: number; modified: number }
export const projectsList = (shared: string) => native<ProjectList>('projects_list', { shared })
export const projectsAdd = (name: string) => native<string>('projects_add', { name })
export type KicadFile = { name: string; text: string }
/** A KiCad file in a project (and its other sheets), to view. */
export const projectKicad = (project: string, path: string) => native<KicadFile[]>('project_kicad', { project, path })
export const projectsFiles = (project: string) => native<ProjectFile[]>('projects_files', { project })
export const projectsImportMimir = () => native<number>('projects_import_mimir')
/** Skill packs for Mimir (src-tauri/src/skill_packs.rs). */
export type SkillPack = { id: string; title: string; description: string; skills: number; installed: boolean }
export type SkillPacksStatus = { source: string; commit: string; folder: string; packs: SkillPack[]; outdated: boolean }
export const skillPacksStatus = () => native<SkillPacksStatus>('skill_packs_status')
export const skillPacksInstall = (packs: string[]) => native<SkillPacksStatus>('skill_packs_install', { packs })
/** ChatGPT as a panel at the side of the window (src-tauri/src/chatgpt.rs), placed at `x, y, w, h`; `text` goes in
 *  its message box for the person to send, and chats saved from it go in `folder` (default "ChatGPT"). */
export const chatgptShow = (text: string | null, folder: string | null, x: number, y: number, w: number, h: number) => native<void>('chatgpt_show', { text, folder, x, y, w, h })
export const chatgptHide = () => native<void>('chatgpt_hide')
export const chatgptNew = () => native<void>('chatgpt_new')
export const chatgptSave = () => native<void>('chatgpt_save')
/** Attaches a photo to the panel's message box (the person sends it). */
export const chatgptAttachImage = (path: string) => native<void>('chatgpt_attach_image', { path })
/** Reads the panel's chat back; it arrives as a `chatgpt-chat` event. */
export const chatgptRead = () => native<void>('chatgpt_read')
/** What Mimir changed or sent (src-tauri/src/bridgelink/mimir_api.rs). */
export type MimirActivity = { at: number; action: string; detail: string; ok: boolean; outward: boolean }
export const mimirActivity = () => native<MimirActivity[]>('mimir_activity')
/** The Browser tab's page (src-tauri/src/browser.rs): placed over the tab's area in logical pixels. */
export const browserShow = (tab: string, url: string | null, x: number, y: number, w: number, h: number) => native<void>('browser_show', { tab, url, x, y, w, h })
export const browserHide = (tab: string) => native<void>('browser_hide', { tab })
/** Pauses the videos and sounds in a browser or TV page. */
export const browserPause = (tab: string) => native<void>('browser_pause', { tab })
export const browserClose = (tab: string) => native<void>('browser_close', { tab })
/** Find in page: `step` "new" when what's typed changed. `current` counts from 1 (0: no match). */
export const browserFind = (tab: string, query: string, step: 'new' | 'next' | 'prev' | 'clear') => native<{ count: number; current: number }>('browser_find', { tab, query, step })
export const browserZoom = (tab: string, factor: number) => native<void>('browser_zoom', { tab, factor })
export const browserPrint = (tab: string) => native<void>('browser_print', { tab })
export const browserGo = (tab: string, action: 'back' | 'forward' | 'reload' | 'stop') => native<void>('browser_go', { tab, action })
export type PagesStatus = { open: number; hidden: number; asleep: number; memoryTotal: number; memoryAvailable: number }
/** Hidden web pages sleep after `minutes` (0: never), except `keep` (Browser-tab ids, or "chatgpt"). */
export const browserSleepSettings = (minutes: number, keep: string[]) => native<void>('browser_sleep_settings', { minutes, keep })
/** Saved passwords for web pages (src-tauri/src/passwords.rs): the window never gets one unless asked to show it. */
export type SavedLogin = { origin: string; username: string; saved: number; used: number }
export type PasswordOffer = { id: number; label: string; origin: string; username: string; update: boolean }
export const passwordsSettings = (offer: boolean, fill: boolean) => native<void>('passwords_settings', { offer, fill })
export const passwordAnswer = (id: number, answer: 'save' | 'never' | 'later') => native<void>('password_answer', { id, answer })
export const passwordsList = () => native<{ logins: SavedLogin[]; never: string[] }>('passwords_list')
export const passwordReveal = (origin: string, username: string) => native<string>('password_reveal', { origin, username })
export const passwordDelete = (origin: string, username: string) => native<void>('password_delete', { origin, username })
export const passwordUnblock = (origin: string) => native<void>('password_unblock', { origin })
export const passwordsForPage = (tab: string) => native<string[]>('passwords_for_page', { tab })
export const passwordFill = (tab: string, username: string) => native<void>('password_fill', { tab, username })
export const browserPagesStatus = () => native<PagesStatus>('browser_pages_status')
export const browserSleepNow = () => native<number>('browser_sleep_now')
export const browserFillCode = (code: string) => native<number>('browser_fill_code', { code })
/** The Manga library (src-tauri/src/manga.rs): series folders of .cbz/.zip chapters or image folders, in the synced folder. */
export type MangaChapter = { id: string; title: string }
export type MangaProgress = { chapters?: Record<string, { page: number; pages: number; done: boolean; at: number }>; last?: string; at?: number; bookmarks?: Record<string, number[]> }
export type MangaMeta = { title?: string; description?: string; genres?: string[]; status?: string; author?: string; anilistId?: number; year?: number; url?: string; format?: string; sourceChapterCount?: number; attribution?: { author: string; url: string; license: string; licenseUrl: string; source: string } }
export type MangaSeries = { name: string; chapters: MangaChapter[]; meta: MangaMeta; progress: MangaProgress; hasCover: boolean; modified: number }
export type MangaLibrary = { root: string; series: MangaSeries[] }
export type MangaDetails = MangaMeta & { nativeTitle?: string; cover?: string }
export type MangaSourceChapter = { title: string; url: string }
export type MangaSourceManga = { title: string; url: string; coverUrl?: string }
export const mangaLibrary = (shared: string) => native<MangaLibrary>('manga_library', { shared })
export const mangaPages = (series: string, chapter: string) => native<number>('manga_pages', { series, chapter })
export const mangaAdd = (series: string, paths: string[]) => native<number>('manga_add', { series, paths })
export const mangaCreateSeries = (title: string, sourceUrl: string, coverUrl?: string) => native<string>('manga_create_series', { title, sourceUrl, coverUrl: coverUrl ?? null })
/** Downloads one public CBZ/ZIP or reader-page link, or direct image links (one per line). */
export const mangaImportLinks = (series: string, links: string[], title?: string) => native<number>('manga_import_links', { series, links, title: title?.trim() || null })
export const mangaSourceChapters = (sourceUrl: string) => native<MangaSourceChapter[]>('manga_source_chapters', { sourceUrl })
export const mangaSourceCatalog = (sourceUrl: string, page = 1, query = '') => native<MangaSourceManga[]>('manga_source_catalog', { sourceUrl, page, query: query || null })
/** Starts a chapter in the native reader after caching page one; remaining pages cache as read. */
export const mangaStreamLink = (series: string, link: string, title: string) => native<MangaChapter>('manga_stream_link', { series, link, title })
export const mangaSaveMeta = (series: string, meta: Partial<MangaMeta>) => native<MangaMeta>('manga_save_meta', { series, meta })
export const mangaProgress = (series: string, chapter: string, page: number, pages: number) => native<MangaProgress>('manga_progress', { series, chapter, page, pages })
export const mangaBookmark = (series: string, chapter: string, page: number) => native<MangaProgress>('manga_bookmark', { series, chapter, page })
export const mangaRemove = (series: string, chapter?: string) => native<void>('manga_remove', { series, chapter: chapter ?? null })
export const mangaSearchDetails = (query: string) => native<MangaDetails[]>('manga_search_details', { query })
export const mangaApplyDetails = (series: string, details: MangaDetails) => native<MangaMeta>('manga_apply_details', { series, details })
export const mangaAddPeppercarrot = (episodes: number[]) => native<number>('manga_add_peppercarrot', { episodes })
export const notesCreateMarkdown = (title: string, folder: string, kind: 'note' | 'list', markdown: string) => native<Note>('notes_create_markdown', { title, folder, kind, markdown })

/** The built-in ad and pop-up blocker for web pages (src-tauri/src/adblock/). */
export type AdblockStatus = { enabled: boolean; updated: number; lists: number; servers: number; hiding: number; scriptlets: number; annoyances: boolean; popups: boolean; error: string | null }
export const adblockStatus = () => native<AdblockStatus>('adblock_status')
export const adblockSet = (enabled: boolean) => native<AdblockStatus>('adblock_set', { enabled })
export const adblockAllowSites = (sites: string[]) => native<AdblockStatus>('adblock_allow_sites', { sites })
export const adblockUpdate = () => native<AdblockStatus>('adblock_update')
export const adblockOptions = (annoyances: boolean, popups: boolean, popupSites: string[]) => native<AdblockStatus>('adblock_options', { annoyances, popups, popupSites })

/** Chrome extensions for web pages, Windows only (src-tauri/src/extensions.rs). */
export type BrowserExtension = { id: string; name: string; version: string; description: string }
export const extensionsList = () => native<BrowserExtension[]>('extensions_list')
export const extensionsAdd = (path: string) => native<BrowserExtension>('extensions_add', { path })
export const extensionsRemove = (id: string) => native<void>('extensions_remove', { id })
export const extensionsGetUblock = () => native<BrowserExtension>('extensions_get_ublock')
/** Picks an extension: an unpacked folder, or a .crx / .zip file. */
export async function pickExtension(folder: boolean): Promise<string | null> {
  if (!isTauri()) return null
  const picked = folder ? await open({ directory: true, multiple: false }) : await open({ multiple: false, filters: [{ name: 'Chrome extension', extensions: ['crx', 'zip'] }] })
  return typeof picked === 'string' ? picked : null
}

/** Speech-to-text models for lecture recording, downloaded once (src-tauri/src/models.rs). */
export type ModelsStatus = { engine: boolean; models: string[]; downloading: boolean }
export const modelsStatus = () => native<ModelsStatus>('models_status')
export const modelsDownload = (model: string) => native<ModelsStatus>('models_download', { model })
export const ocrLanguagesStatus = () => native<string[]>('ocr_languages_status')
export const ocrLanguagesDownload = (languages: string[]) => native<string[]>('ocr_languages_download', { languages })
export const modelsRemove = (model: string) => native<ModelsStatus>('models_remove', { model })

/** Drawings in notes, kept in the shared folder (src-tauri/src/drawings.rs). */
export const drawingLoad = (id: string) => native<{ scene: string | null; svg: string | null }>('drawing_load', { id })
/** Handwriting in notes (src-tauri/src/ink.rs): the page setup, every device's stroke log, and
 *  which pages have a background picture. */
export type InkFiles = { doc: string | null; logs: Array<[string, string[]]>; backgrounds: number[]; /** This device's log. */ me: string }
export const inkLoad = (id: string) => native<InkFiles>('ink_load', { id })
export const inkSetDoc = (id: string, doc: string) => native<void>('ink_set_doc', { id, doc })
export const inkAppend = (id: string, lines: string[]) => native<void>('ink_append', { id, lines })
export const inkCompact = (id: string, lines: string[]) => native<void>('ink_compact', { id, lines })
export const inkBackground = (id: string, page: number) => native<string | null>('ink_background', { id, page })
/** A picture for a note (an image block), by its id (note_images.rs). */
export async function noteImageSave(id: string, bytes: Uint8Array): Promise<void> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return invoke<void>('note_image_save', bytes, { headers: { 'x-id': id } })
}
/** A note's picture as a data URL, or null while it isn't on this computer yet. */
export const noteImageLoad = (id: string) => native<string | null>('note_image_load', { id })
export async function inkSetBackground(id: string, page: number, png: Uint8Array): Promise<void> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  return invoke<void>('ink_set_background', png, { headers: { 'x-id': id, 'x-page': String(page) } })
}
export const drawingSave = (id: string, scene: string, svg: string) => native<void>('drawing_save', { id, scene, svg })
/** Daily backups of notes, the calendar and settings in the shared folder (src-tauri/src/backups.rs). */
export type BackupInfo = { path: string; computer: string; date: string; made: number; notes: number; events: number; study: number; bytes: number; mine: boolean }
export type BackupRestored = { notes: number; events: number; study: number; settings: unknown | null }
export const backupsList = () => native<BackupInfo[]>('backups_list')
/** Everything (notes, calendar, settings, circuits, programs) in one .zip, and bringing one back. */
export const backupExport = (path: string) => native<string>('backup_export', { path })
export const backupImport = (path: string, settings: boolean) => native<BackupRestored>('backup_import', { path, settings })
/** This semester's courses and Study state in one .zip (study.rs). */
export const studyExportSemester = (path: string) => native<string>('study_export_semester', { path })
export async function pickSemesterZip(): Promise<string | null> {
  if (!isTauri()) return null
  return (await save({ defaultPath: `Semester ${new Date().toISOString().slice(0, 10)}.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] })) ?? null
}

export async function pickBackupFile(mode: 'open' | 'save'): Promise<string | null> {
  if (!isTauri()) return null
  const filters = [{ name: 'BridgeDeck export', extensions: ['zip'] }]
  if (mode === 'save') return (await save({ defaultPath: `BridgeDeck ${new Date().toISOString().slice(0, 10)}.zip`, filters })) ?? null
  const picked = await open({ multiple: false, filters })
  return typeof picked === 'string' ? picked : null
}
export const backupNow = () => native<string>('backup_now')
export const backupRestore = (path: string, notes: boolean, events: boolean, settings: boolean, study: boolean) => native<BackupRestored>('backup_restore', { path, notes, events, settings, study })
/** Logic circuits, kept in the shared folder (src-tauri/src/circuits.rs). */
export type CircuitFile = { project: string; name: string; modified: number }
export const circuitsList = () => native<CircuitFile[]>('circuits_list')
export const circuitLoad = (project: string, name: string) => native<string>('circuit_load', { project, name })
export const circuitSave = (project: string, name: string, circuit: string) => native<void>('circuit_save', { project, name, circuit })
/** Saves a lab report page next to the circuits and returns its path. */
export const reportSave = (project: string, name: string, html: string) => native<string>('report_save', { project, name, html })
export const circuitDelete = (project: string, name: string) => native<void>('circuit_delete', { project, name })
/** Canvas: the calendar feed and the API with an access token (src-tauri/src/canvas.rs). */
/** A final exam schedule page's HTML (canvas.rs finals_page). */
export const finalsPage = (url: string) => native<string>('finals_page', { url })
export const calendarSubscription = (url: string) => native<string>('calendar_subscription', { url })
export const canvasFeed = (feed: string) => native<string>('canvas_feed', { feed })
/** Downloads a Canvas course's files into its Study folder; unchanged ones are skipped (canvas.rs). */
export const canvasDownloadFiles = (base: string, token: string, canvasId: string, course: string) => native<{ saved: string[]; failed: string[]; tooBig: number }>('canvas_download_files', { base, token, canvasId, course })
export const canvasApi = <T = unknown>(base: string, token: string, path: string) => native<T>('canvas_api', { base, token, path })
export const examSites = (sites: string[]) => native<void>('exam_sites', { sites })
/** Crashes and errors on this computer (src-tauri/src/errorlog.rs). */
export type ErrorLog = { text: string; entries: number; crashes: number; path: string }
export const errorLogRead = () => native<ErrorLog>('error_log_read')
export const errorLogAdd = (source: string, message: string) => native<void>('error_log_add', { source, message })
export const errorLogClear = () => native<void>('error_log_clear')
/** Python cells in notes, run by this computer's Python 3 (src-tauri/src/python.rs). */
export type PythonRun = { ok: boolean; stdout: string; stderr: string; images: string[]; ms: number; timedOut: boolean; version: string }
export const pythonStatus = () => native<string | null>('python_status')
export const pythonRun = (code: string) => native<PythonRun>('python_run', { code })

/** The Code tab's languages, run by the compilers on this computer (src-tauri/src/code.rs). */
export type CodeLanguage = { id: string; name: string; ext: string; available: boolean; version: string; paths: string[]; install: string }
export type CodeStep = { ok: boolean; stdout: string; stderr: string; exitCode: number | null; ms: number; timedOut: boolean }
export type CodeVariable = { name: string; size: string; class: string; value: string }
export type CodeRun = { compile: CodeStep | null; run: CodeStep | null; file: string; images: string[]; workspace: CodeVariable[] }
/** A live run (code.rs): the build, the output as it comes, and the end (with the plots it drew). */
export type CodeEvent = { id: number; kind: 'compile' | 'out' | 'err' | 'exit'; text: string; ok: boolean; exitCode: number | null; ms: number; timedOut: boolean; file: string; images: string[]; workspace: CodeVariable[] }
export type CodeFile = { name: string; language: string; modified: number }
/** The activity log (src-tauri/src/activity.rs), this computer's hardware, and the safety stop
 *  (watchdog.rs) that stops the AI models before they freeze the computer. */
export type ActivityLog = { text: string; mimir: string; path: string }
export const activityRead = () => native<ActivityLog>('activity_read')
export const activityAdd = (entries: Array<{ kind: string; source: string; message: string }>) => native<void>('activity_add', { entries })
export const activityClear = () => native<void>('activity_clear')
export const aiSpeedLog = () => native<{ speed: string; activity: string }>('ai_speed_log')
export type Gpu = { name: string; totalBytes: number; usedBytes: number | null; freeBytes: number | null; shared: boolean }
export type Hardware = { ramTotal: number; ramAvailable: number; cpu: string; cores: number; gpus: Gpu[] }
export const hardwareInfo = () => native<Hardware>('hardware_info')
export type SafetySettings = { enabled: boolean; memoryPercent: number; vramPercent: number; closeApp: boolean }
export type SafetyStatus = { settings: SafetySettings; memoryUsedPercent: number; vramUsedPercent: number | null; aiRunning: boolean; lastStop: string | null }
export const safetyStatus = () => native<SafetyStatus>('safety_status')
export const safetySet = (settings: SafetySettings) => native<SafetySettings>('safety_set', { settings })
export const safetyStopAi = () => native<number>('safety_stop_ai')
export type MemoryUsage = { name: string; bytes: number; count: number }
export type MemoryReport = { total: number; available: number; swapUsed: number; groups: MemoryUsage[]; others: MemoryUsage[] }
export const memoryReport = () => native<MemoryReport>('memory_report')
export const codeLanguages = (refresh = false) => native<CodeLanguage[]>('code_languages', { refresh })
export const codeRun = (language: string, source: string, input: string, limitSecs: number) => native<CodeRun>('code_run', { language, source, input, limitSecs })
export const codeStart = (language: string, source: string, input: string, limitSecs: number) => native<number>('code_start', { language, source, input, limitSecs })
export const codeInput = (id: number, text: string, close = false) => native<void>('code_input', { id, text, close })
export const codeStop = (id: number) => native<void>('code_stop', { id })
/** Installs an Octave package (control, signal, statistics, symbolic) from Octave Forge. */
export const codeOctaveInstall = (name: string) => native<string>('code_octave_install', { name })
export const codeFiles = () => native<CodeFile[]>('code_files')
export const codeLoad = (name: string, language: string) => native<string>('code_load', { name, language })
/** A MATLAB/Octave script published as an HTML report beside it; returns its path (code.rs). */
export const codePublish = (name: string, source: string) => native<string>('code_publish', { name, source })
export const codeSave = (name: string, language: string, source: string) => native<void>('code_save', { name, language, source })
export const codeDelete = (name: string, language: string) => native<void>('code_delete', { name, language })
export type ArduinoStatus = { cli: string | null; version: string; avr: boolean }
export type ArduinoBuild = { ok: boolean; output: string; hex: string | null; ms: number }
export type ArduinoPort = { address: string; label: string; board: string | null; fqbn: string | null }
export const arduinoStatus = () => native<ArduinoStatus>('arduino_status')
export const arduinoSetup = () => native<string>('arduino_setup')
export const arduinoCompile = (source: string, fqbn: string) => native<ArduinoBuild>('arduino_compile', { source, fqbn })
export const arduinoPorts = () => native<ArduinoPort[]>('arduino_ports')
export const arduinoUpload = (source: string, fqbn: string, port: string) => native<ArduinoBuild>('arduino_upload', { source, fqbn, port })
export type CadFile = { name: string; modified: number }
export const cadFiles = () => native<CadFile[]>('cad_files')
export const cadLoad = (name: string) => native<string>('cad_load', { name })
export const cadSave = (name: string, source: string) => native<void>('cad_save', { name, source })
export const cadDelete = (name: string) => native<void>('cad_delete', { name })
/** Where to save an export (the save dialog), as STL or STEP. */
export async function pickCadExport(name: string, kind: 'stl' | 'step'): Promise<string | null> {
  if (!isTauri()) return null
  return (await save({ defaultPath: `${name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Part'}.${kind}`, filters: [{ name: kind.toUpperCase(), extensions: kind === 'stl' ? ['stl'] : ['step', 'stp'] }] })) ?? null
}
export async function cadExport(path: string, bytes: Uint8Array): Promise<void> {
  if (!isTauri()) throw new Error('This needs the native BridgeDeck app.')
  await invoke('cad_export', bytes, { headers: { 'x-path': encodeURIComponent(path) } })
}
/** SolidCraft, the Fusion-style CAD app, downloaded once and served from this computer (src-tauri/src/solidcraft.rs). */
export type SolidCraftStatus = { installed: boolean; version: string; downloadMb: number }
export const solidcraftStatus = () => native<SolidCraftStatus>('solidcraft_status')
export const solidcraftInstall = () => native<void>('solidcraft_install')
export const solidcraftServe = () => native<string>('solidcraft_serve')
/** Earlier versions of notes (src-tauri/src/note_history.rs) and circuits (circuits.rs). */
export type NoteVersionInfo = { at: number; title: string; preview: string; chars: number }
export const noteVersions = (id: string) => native<NoteVersionInfo[]>('note_versions', { id })
export const noteVersion = (id: string, at: number) => native<{ at: number; title: string; markdown: string }>('note_version', { id, at })
export const noteVersionRestore = (id: string, at: number) => native<Note>('note_version_restore', { id, at })
export const circuitVersions = (project: string, name: string) => native<number[]>('circuit_versions', { project, name })
export const circuitVersionLoad = (project: string, name: string, at: number) => native<string>('circuit_version_load', { project, name, at })
/** A project's parts list (parts.csv) and settings (project.json) in its folder (projects.rs). */
export const projectFileRead = (project: string, name: 'parts.csv' | 'project.json') => native<string | null>('project_file_read', { project, name })
export const projectFileWrite = (project: string, name: 'parts.csv' | 'project.json', text: string) => native<void>('project_file_write', { project, name, text })
/** Recently copied text, kept in memory on this computer (clipboard.rs). */
export type ClipboardEntry = { text: string; at: number; from: string }
export const clipboardHistorySettings = (enabled: boolean) => native<void>('clipboard_history_settings', { enabled })
export const clipboardHistory = () => native<ClipboardEntry[]>('clipboard_history')
export const clipboardHistoryClear = () => native<void>('clipboard_history_clear')
export const clipboardPut = (text: string) => native<void>('clipboard_put', { text })
/** Password-locked notes: the Markdown to encrypt, putting Markdown back, forgetting old versions. */
export const notesMarkdown = (id: string) => native<string>('notes_markdown', { id })
export const notesReplaceMarkdown = (id: string, markdown: string) => native<Note>('notes_replace_markdown', { id, markdown })
export const noteHistoryClear = (id: string) => native<void>('note_history_clear', { id })
/** The phone page on the local network (src-tauri/src/phone.rs). */
export type PhoneStatus = { running: boolean; urls: string[]; error: string }
export const phoneSettings = (enabled: boolean, tailscale = false, https = false) => native<PhoneStatus>('phone_settings', { enabled, tailscale, https })
export const phoneStatus = () => native<PhoneStatus>('phone_status')
export const phoneNewKey = () => native<PhoneStatus>('phone_new_key')
export const phonePublish = (snapshot: unknown) => native<void>('phone_publish', { snapshot })
export const browserHas = (tab: string) => native<boolean>('browser_has', { tab })
/** The Spotify desktop app on this computer (src-tauri/src/spotify.rs). */
export type NowPlaying = { supported: boolean; running: boolean; playing: boolean; title: string; artist: string; album: string; artwork: string; positionMs: number | null; durationMs: number | null; volume: number | null; error: string }
export const spotifyStatus = () => native<NowPlaying>('spotify_status')
export const spotifyControl = (action: 'playpause' | 'next' | 'previous' | 'volume', value?: number) => native<NowPlaying>('spotify_control', { action, value: value ?? null })
export const spotifyOpen = () => native<void>('spotify_open')
