import { auth } from '@clerk/nextjs/server'
import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

async function redis(command: string[]) {
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) throw new Error('Storage not configured')
  const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(command), cache: 'no-store' })
  const data = await response.json()
  if (!response.ok || data.error) throw new Error('Storage request failed')
  return data.result
}

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
}

export async function GET() {
  const { userId } = await auth()
  if (!userId) return reply({ error: 'Unauthorized' }, 401)
  try {
    const entries = await redis(['HVALS', 'avatars:v1:' + userId])
    return reply({ avatars: (entries || []).map((entry: string) => JSON.parse(entry)) })
  } catch { return reply({ error: 'Unable to load avatars' }, 503) }
}

export async function PUT(req: NextRequest) {
  const { userId } = await auth()
  if (!userId) return reply({ error: 'Unauthorized' }, 401)
  try {
    const raw = await req.text()
    if (Buffer.byteLength(raw, 'utf8') > 512000) return reply({ error: 'Avatar too large; use hosted media URLs' }, 413)
    let avatar
    try { avatar = JSON.parse(raw) } catch { return reply({ error: 'Invalid JSON' }, 400) }
    if (!avatar || !validId(avatar.id) || typeof avatar.name !== 'string' || !avatar.name.trim() || avatar.name.length > 200) return reply({ error: 'Invalid avatar' }, 400)
    const record = { ...avatar, ownerId: userId, schemaVersion: 1, updatedAt: new Date().toISOString() }
    // Atomic per-avatar update; never overwrite another avatar in the same account.
    if (req.nextUrl.searchParams.get('import') === '1') {
      const inserted = await redis(['HSETNX', 'avatars:v1:' + userId, avatar.id, JSON.stringify(record)])
      return reply({ imported: inserted === 1 })
    }
    await redis(['HSET', 'avatars:v1:' + userId, avatar.id, JSON.stringify(record)])
    return reply({ avatar: record })
  } catch { return reply({ error: 'Unable to save avatar' }, 503) }
}

export async function DELETE(req: NextRequest) {
  const { userId } = await auth()
  if (!userId) return reply({ error: 'Unauthorized' }, 401)
  const id = req.nextUrl.searchParams.get('id')
  if (!validId(id)) return reply({ error: 'Invalid avatar ID' }, 400)
  try {
    await redis(['HDEL', 'avatars:v1:' + userId, id])
    return reply({ success: true })
  } catch { return reply({ error: 'Unable to delete avatar' }, 503) }
}
