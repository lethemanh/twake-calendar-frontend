import { PreviewVideoLink } from '@common/components/EventPreview/PreviewVideoLink'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../utils/Renderwithproviders'

const { fetchJSON } = vi.hoisted(() => ({ fetchJSON: vi.fn() }))
const requestEntry = vi.fn<typeof fetch>()
vi.mock('@common/utils/sdkSession', () => ({
  ensureSdkSignedIn: (): Promise<{ fetchJSON: typeof fetchJSON }> =>
    Promise.resolve({ fetchJSON })
}))

const MEET_ORIGIN = 'https://meet.example.com'
const MEETING_URL = `${MEET_ORIGIN}/abc-defg-hij`
const SERVICE_URL = `${MEET_ORIGIN}/intents?intent=visio-test`
const ROOM_UUID = '550e8400-e29b-41d4-a716-446655440000'
const LABEL = 'eventPreview.joinVideo'

const signedIn = {
  user: {
    userData: {
      email: 'alice@example.com',
      name: 'Alice',
      workplaceFqdn: 'work.example.com'
    },
    tokens: { id_token: 'test-id-token', access_token: 'test-access-token' }
  }
}

function serviceMessage(
  frame: HTMLIFrameElement,
  event: string,
  data: Record<string, unknown> = {}
): void {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: MEET_ORIGIN,
        source: frame.contentWindow,
        data: { type: `intent-visio-test:${event}`, ...data }
      })
    )
  })
}

beforeEach(() => {
  vi.stubGlobal('VIDEO_CONFERENCE_BASE_URL', MEET_ORIGIN)
  vi.stubGlobal('fetch', requestEntry)
  requestEntry.mockReset().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        livekit: { room: ROOM_UUID, token: 'test-livekit-token' }
      })
    )
  )
  fetchJSON.mockReset().mockResolvedValue({
    data: {
      id: 'visio-test',
      attributes: { services: [{ href: SERVICE_URL }] }
    }
  })
})

afterEach(() => vi.unstubAllGlobals())

it('requests entry to the saved room and sends the LiveKit credentials in the intent handshake', async () => {
  vi.stubGlobal('VISIO_ROOM_INTENT_ENABLED', true)
  renderWithProviders(<PreviewVideoLink meetingLink={MEETING_URL} />, signedIn)
  fireEvent.click(screen.getByRole('link', { name: LABEL }))
  const frame = await screen.findByTitle<HTMLIFrameElement>(LABEL)
  const dialog = screen.getByRole('dialog', { name: LABEL })

  expect(within(dialog).queryByRole('heading')).toBeNull()
  expect(frame.src).toBe(SERVICE_URL)
  expect(frame.allow).toContain('microphone; camera')
  expect(requestEntry).toHaveBeenCalledWith(
    new URL(`${MEET_ORIGIN}/api/v1.0/rooms/abc-defg-hij/request-entry/`),
    expect.objectContaining({
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-access-token',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ username: 'Alice' }),
      redirect: 'error'
    })
  )
  expect(fetchJSON).toHaveBeenCalledWith(
    '/intents?force_session_id=true',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'io.cozy.intents',
          attributes: {
            action: 'OPEN',
            type: 'io.cozy.visio.rooms',
            permissions: []
          }
        }
      })
    })
  )

  if (!frame.contentWindow) throw new Error('Missing Meet frame window')
  const postMessage = vi.spyOn(frame.contentWindow, 'postMessage')
  serviceMessage(frame, 'ready')
  expect(postMessage).toHaveBeenCalledWith(
    {
      room: ROOM_UUID,
      token: 'test-livekit-token',
      audio: false,
      video: false,
      displayName: 'Alice'
    },
    MEET_ORIGIN
  )
  fireEvent.click(screen.getByRole('button', { name: 'actions.close' }))
  expect(postMessage).toHaveBeenCalledWith(
    { type: 'intent-visio-test:data', data: { leave: true } },
    MEET_ORIGIN
  )
  expect(screen.queryByTitle(LABEL)).toBeNull()
})

it('offers the saved URL if the Meet service rejects the join', async () => {
  vi.stubGlobal('VISIO_ROOM_INTENT_ENABLED', true)
  renderWithProviders(<PreviewVideoLink meetingLink={MEETING_URL} />, signedIn)
  fireEvent.click(screen.getByRole('link', { name: LABEL }))
  const frame = await screen.findByTitle<HTMLIFrameElement>(LABEL)
  serviceMessage(frame, 'ready')
  serviceMessage(frame, 'result', {
    result: { event: 'error', code: 'unsupported' }
  })

  const dialog = screen.getByRole('dialog', { name: LABEL })
  expect(within(dialog).getByRole('alert')).toHaveTextContent(
    'eventPreview.joinVideoInlineFailed'
  )
  expect(
    within(dialog).getByRole('link', { name: 'eventPreview.openVideoInNewTab' })
  ).toHaveAttribute('href', MEETING_URL)
  expect(screen.queryByTitle(LABEL)).toBeNull()
})

it('keeps a third-party conference link as a direct join', () => {
  vi.stubGlobal('VISIO_ROOM_INTENT_ENABLED', true)
  const url = 'https://another.example.com/abc-defg-hij'
  renderWithProviders(<PreviewVideoLink meetingLink={url} />, signedIn)
  const link = screen.getByRole('link', { name: LABEL })

  expect(fireEvent.click(link)).toBe(true)
  expect(link).toHaveAttribute('href', url)
  expect(fetchJSON).not.toHaveBeenCalled()
  expect(requestEntry).not.toHaveBeenCalled()
})

it('offers the saved link when Meet requires admission through the lobby', async () => {
  vi.stubGlobal('VISIO_ROOM_INTENT_ENABLED', true)
  requestEntry.mockResolvedValueOnce(Response.json({ livekit: null }))
  renderWithProviders(<PreviewVideoLink meetingLink={MEETING_URL} />, signedIn)
  fireEvent.click(screen.getByRole('link', { name: LABEL }))

  const fallback = await screen.findByRole('link', {
    name: 'eventPreview.openVideoInNewTab'
  })
  expect(fallback).toHaveAttribute('href', MEETING_URL)
  expect(fetchJSON).not.toHaveBeenCalled()
})

it('explains when Cozy finds Visio in the registry without an installed service', async () => {
  vi.stubGlobal('VISIO_ROOM_INTENT_ENABLED', true)
  fetchJSON.mockResolvedValueOnce({
    data: {
      id: 'visio-test',
      attributes: {
        services: [],
        availableApps: [{ slug: 'visio', name: 'Visio' }]
      }
    }
  })
  renderWithProviders(<PreviewVideoLink meetingLink={MEETING_URL} />, signedIn)
  fireEvent.click(screen.getByRole('link', { name: LABEL }))

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'eventPreview.visioServiceUnavailable'
  )
  expect(
    screen.getByRole('link', { name: 'eventPreview.openVideoInNewTab' })
  ).toHaveAttribute('href', MEETING_URL)
  expect(screen.queryByTitle(LABEL)).toBeNull()
})

it('opens the saved Visio link directly by default', () => {
  renderWithProviders(<PreviewVideoLink meetingLink={MEETING_URL} />, signedIn)
  const link = screen.getByRole('link', { name: LABEL })

  expect(fireEvent.click(link)).toBe(true)
  expect(link).toHaveAttribute('href', MEETING_URL)
  expect(link).toHaveAttribute('target', '_blank')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(fetchJSON).not.toHaveBeenCalled()
})
