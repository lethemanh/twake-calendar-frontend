import { api } from '@common/utils/apiUtils'

interface VideoConferenceRoom {
  url: string
}

interface MeetRoomJoin {
  room: string
  token: string
}

const MEET_ROOM_UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

/**
 * Ask the side service to create a Meet room owned by the authenticated user.
 *
 * Resolves to null when the side service does not bind the route (404), that
 * is when Meet is not configured there: the caller then falls back to a
 * meeting code of its own.
 */
export async function createVideoConferenceRoom(): Promise<string | null> {
  const response = await api.post('api/videoconference', {
    throwHttpErrors: false
  })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(
      `createVideoConferenceRoom failed with status ${response.status}`
    )
  }
  const room = await response.json<VideoConferenceRoom>()
  return room.url
}

/** Requests access to the saved room as the signed-in user, through Meet's lobby rules. */
export async function requestMeetRoomEntry({
  origin,
  slug,
  accessToken,
  displayName,
  signal
}: {
  origin: string
  slug: string
  accessToken: string
  displayName: string
  signal: AbortSignal
}): Promise<MeetRoomJoin> {
  const url = new URL(
    `/api/v1.0/rooms/${encodeURIComponent(slug)}/request-entry/`,
    origin
  )
  if (url.protocol !== 'https:') throw new Error('Meet requires HTTPS')

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ username: displayName }),
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal
  })
  if (!response.ok) {
    throw new Error(`Meet room entry failed with status ${response.status}`)
  }
  const data: unknown = await response.json()
  const livekit =
    data && typeof data === 'object' && 'livekit' in data ? data.livekit : null
  if (
    !livekit ||
    typeof livekit !== 'object' ||
    !('room' in livekit) ||
    typeof livekit.room !== 'string' ||
    !MEET_ROOM_UUID.test(livekit.room) ||
    !('token' in livekit) ||
    typeof livekit.token !== 'string' ||
    !livekit.token.trim()
  ) {
    throw new Error('Meet did not grant entry to the room')
  }
  return { room: livekit.room, token: livekit.token }
}
