import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'

// Best-effort burst guard per warm instance; not a distributed delivery quota.
const recentTests = new Map<string, number>()

interface SubscriptionRequest {
  action?: 'upsert' | 'disable' | 'test'
  subscription?: {
    endpoint?: string
    expirationTime?: number | null
    keys?: { p256dh?: string; auth?: string }
  }
  preferences?: {
    timezone?: string
    morningEnabled?: boolean
    morningTime?: string
    eveningEnabled?: boolean
    eveningTime?: string
  }
}

function validTime(value: string | undefined, fallback: string): string {
  return value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback
}

function validTimezone(value: string | undefined): string {
  if (!value) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format()
    return value
  } catch {
    return 'UTC'
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, { status: 405 })

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const authorization = req.headers.get('Authorization') ?? ''
    if (!supabaseUrl || !anonKey || !serviceRoleKey || !authorization) {
      return jsonResponse({ error: 'Push notifications are not configured.' }, { status: 503 })
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
    })
    const { data: userData, error: userError } = await userClient.auth.getUser()
    if (userError || !userData.user) {
      return jsonResponse({ error: 'Authentication required.' }, { status: 401 })
    }

    const body = await req.json() as SubscriptionRequest
    const endpoint = body.subscription?.endpoint?.trim()
    if (!endpoint || !endpoint.startsWith('https://')) {
      return jsonResponse({ error: 'A valid push subscription is required.' }, { status: 400 })
    }

    const admin = createClient(supabaseUrl, serviceRoleKey)
    if (body.action === 'test') {
      // Never accept delivery keys, copy, or a recipient user ID from the caller.
      const { data: device, error: lookupError } = await admin
        .from('push_subscriptions')
        .select('id,endpoint,p256dh,auth_key')
        .eq('endpoint', endpoint)
        .eq('user_id', userData.user.id)
        .maybeSingle()
      if (lookupError) throw lookupError
      if (!device) return jsonResponse({ error: 'Turn on reminders for this device first.' }, { status: 404 })

      // Stored endpoints originate in browsers, but are still untrusted input.
      const target = new URL(device.endpoint)
      const allowedHost = target.hostname.endsWith('.push.apple.com')
        || target.hostname === 'fcm.googleapis.com'
        || target.hostname === 'updates.push.services.mozilla.com'
        || target.hostname.endsWith('.notify.windows.com')
      if (target.protocol !== 'https:' || target.port || target.username || target.password || !allowedHost) {
        return jsonResponse({ error: 'This push service is not supported. Register this device again.' }, { status: 400 })
      }
      const publicKey = Deno.env.get('WEB_PUSH_VAPID_PUBLIC_KEY') ?? ''
      const privateKey = Deno.env.get('WEB_PUSH_VAPID_PRIVATE_KEY') ?? ''
      if (!publicKey || !privateKey) {
        return jsonResponse({ error: 'Push delivery is not configured. Please contact support.' }, { status: 503 })
      }
      const now = Date.now()
      for (const [userId, sentAt] of recentTests) {
        if (now - sentAt >= 30000) recentTests.delete(userId)
      }
      if (recentTests.has(userData.user.id)) {
        return jsonResponse({ error: 'Please wait 30 seconds before sending another test.' }, { status: 429 })
      }
      recentTests.set(userData.user.id, now)
      try {
        await webpush.sendNotification({
          endpoint: device.endpoint,
          keys: { p256dh: device.p256dh, auth: device.auth_key },
        }, JSON.stringify({
          title: 'Your PawStreak test reminder 🐾',
          body: 'Time for a walk? Tap to open PawStreak. Your daily reminders use the schedule you choose in Settings.',
          tag: 'pawstreak-test',
          url: '/app',
        }), {
          TTL: 60,
          urgency: 'high',
          timeout: 10000,
          vapidDetails: {
            subject: Deno.env.get('WEB_PUSH_VAPID_SUBJECT') ?? 'mailto:hello@pawstreakapp.com',
            publicKey,
            privateKey,
          },
        })
        // Acceptance by the push provider is not proof of on-device display.
        return jsonResponse({ accepted: true })
      } catch (error) {
        const status = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 0
        if (status === 404 || status === 410) {
          await admin.from('push_subscriptions').delete().eq('id', device.id).eq('user_id', userData.user.id)
          return jsonResponse({ error: 'This device registration expired. Turn on reminders again.', code: 'subscription_expired' }, { status: 410 })
        }
        return jsonResponse({ error: 'The push service did not accept the test. Please try again later.' }, { status: 502 })
      }
    }
    if (body.action === 'disable') {
      const { error } = await admin
        .from('push_subscriptions')
        .update({ morning_enabled: false, evening_enabled: false, updated_at: new Date().toISOString() })
        .eq('endpoint', endpoint)
        .eq('user_id', userData.user.id)
      if (error) throw error
      return jsonResponse({ saved: true })
    }

    const p256dh = body.subscription?.keys?.p256dh?.trim()
    const authKey = body.subscription?.keys?.auth?.trim()
    if (!p256dh || !authKey) {
      return jsonResponse({ error: 'Push subscription keys are missing.' }, { status: 400 })
    }

    const preferences = body.preferences ?? {}
    const { error } = await admin.from('push_subscriptions').upsert({
      user_id: userData.user.id,
      endpoint,
      p256dh,
      auth_key: authKey,
      expiration_time: body.subscription?.expirationTime ?? null,
      timezone: validTimezone(preferences.timezone),
      morning_enabled: preferences.morningEnabled ?? true,
      morning_time: validTime(preferences.morningTime, '08:00'),
      evening_enabled: preferences.eveningEnabled ?? true,
      evening_time: validTime(preferences.eveningTime, '19:00'),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'endpoint' })
    if (error) throw error

    return jsonResponse({ saved: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not save notification settings.'
    return jsonResponse({ error: message }, { status: 500 })
  }
})

