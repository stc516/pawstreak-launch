import { getSupabaseClient } from './supabase'

export interface PushPreferences {
  morningEnabled: boolean
  morningTime: string
  eveningEnabled: boolean
  eveningTime: string
}

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  morningEnabled: true,
  morningTime: '08:00',
  eveningEnabled: true,
  eveningTime: '19:00',
}

export interface PushNotificationState {
  supported: boolean
  configured: boolean
  installed: boolean
  isIos: boolean
  permission: NotificationPermission | 'unsupported'
  subscribed: boolean
  preferences: PushPreferences
}

function isIosDevice(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isInstalledApp(): boolean {
  const standaloneNavigator = navigator as Navigator & { standalone?: boolean }
  return window.matchMedia('(display-mode: standalone)').matches || standaloneNavigator.standalone === true
}

function isSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function publicVapidKey(): string {
  return import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY?.trim() ?? ''
}

function applicationServerKey(value: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (value.length % 4)) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  return Uint8Array.from(raw, (character) => character.charCodeAt(0))
}

async function readyRegistration(): Promise<ServiceWorkerRegistration> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Notification setup is taking too long. Reopen PawStreak while online and try again.')), 10000)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}

async function invokePush(body: Record<string, unknown>): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Sign in to save notification settings.')
  const { data, error } = await supabase.functions.invoke('push-subscriptions', { body })
  if (error) {
    const message = error.message
    if ('context' in error && error.context instanceof Response) {
      const payload = await error.context.json().catch(() => null)
      if (typeof payload?.error === 'string') throw new Error(payload.error, { cause: payload.code })
    }
    throw new Error(message || 'Could not reach notification settings. Try again while online.')
  }
  if (data?.error) throw new Error(data.error)
  if (body.action === 'test' ? data?.accepted !== true : data?.saved !== true) {
    throw new Error('The server did not confirm this request. Please try again.')
  }
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isSupported()) return null
  const registration = await readyRegistration()
  return registration.pushManager.getSubscription()
}

async function saveSubscription(
  subscription: PushSubscription,
  preferences: PushPreferences,
): Promise<void> {
  await invokePush({
    action: 'upsert',
    subscription: subscription.toJSON(),
    preferences: {
      ...preferences,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    },
  })
}

export async function getPushNotificationState(): Promise<PushNotificationState> {
  const supported = isSupported()
  const subscription = supported ? await currentSubscription() : null
  let preferences = DEFAULT_PUSH_PREFERENCES
  let saved = false

  if (subscription) {
    const supabase = getSupabaseClient()
    if (supabase) {
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('morning_enabled,morning_time,evening_enabled,evening_time')
        .eq('endpoint', subscription.endpoint)
        .maybeSingle()
      if (error) throw new Error('Could not verify your reminder enrollment. Check your connection and retry.')
      if (data) {
        saved = true
        preferences = {
          morningEnabled: data.morning_enabled,
          morningTime: String(data.morning_time).slice(0, 5),
          eveningEnabled: data.evening_enabled,
          eveningTime: String(data.evening_time).slice(0, 5),
        }
      }
    }
  }

  return {
    supported,
    configured: Boolean(publicVapidKey()),
    installed: isInstalledApp(),
    isIos: isIosDevice(),
    permission: supported ? Notification.permission : 'unsupported',
    subscribed: Boolean(subscription) && saved && Notification.permission === 'granted',
    preferences,
  }
}

export async function enablePushNotifications(
  preferences: PushPreferences = DEFAULT_PUSH_PREFERENCES,
): Promise<void> {
  if (isIosDevice() && !isInstalledApp()) {
    throw new Error('On iPhone, add PawStreak to your Home Screen before enabling notifications.')
  }
  if (!isSupported()) throw new Error('Push notifications are not supported on this browser. On iPhone, use iOS 16.4 or later.')
  const vapidKey = publicVapidKey()
  if (!vapidKey) throw new Error('Push notifications still need their production key configured.')

  // Keep the permission request in the user's tap, before any network await.
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked. Enable them in your device settings.'
      : 'Notification permission was not granted.')
  }

  const registration = await readyRegistration()
  const existing = await registration.pushManager.getSubscription()
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey(vapidKey),
  })
  await saveSubscription(subscription, preferences)
}

export async function updatePushPreferences(preferences: PushPreferences): Promise<void> {
  const subscription = await currentSubscription()
  if (!subscription) {
    await enablePushNotifications(preferences)
    return
  }
  await saveSubscription(subscription, preferences)
}

export async function disablePushNotifications(): Promise<void> {
  const subscription = await currentSubscription()
  if (!subscription) return
  await invokePush({ action: 'disable', subscription: subscription.toJSON() })
}

export async function sendTestPushNotification(): Promise<void> {
  const subscription = await currentSubscription()
  if (!subscription || Notification.permission !== 'granted') {
    throw new Error('Turn on reminders for this device first.')
  }
  try {
    await invokePush({ action: 'test', subscription: { endpoint: subscription.endpoint } })
  } catch (error) {
    if (error instanceof Error && error.cause === 'subscription_expired') await subscription.unsubscribe()
    throw error
  }
}
