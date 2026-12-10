import { useAppSelector } from '@common/app/hooks'
import { selectPlatformURL } from '@common/app/selectors/selectPlatformURL'
import { VideoLink } from '@common/components/Event/components/VideoLink'
import { Dialog } from '@common/ds/Dialog/Dialog'
import { requestMeetRoomEntry } from '@common/features/Events/VideoConferenceDao'
import { makeIntentFetch } from '@common/features/Tdrive/hooks/useTdrivePicker'
import { ensureSdkSignedIn } from '@common/utils/sdkSession'
import { resolveVisioTemplate } from '@common/utils/videoConferenceUtils'
import { visuallyHidden } from '@common/utils/visuallyHidden'
import {
  Box,
  Button,
  CircularProgress,
  DialogActions,
  DialogContent,
  IconButton
} from '@linagora/twake-mui'
import CloseIcon from '@mui/icons-material/Close'
import Intents, { type StartedIntent } from 'cozy-interapp'
import {
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useState
} from 'react'
import { useI18n } from 'twake-i18n'

const READY_TIMEOUT_MS = 30_000
const ROOM_SLUG = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/

function visioRoomFromLink(link: string, baseUrl: string): string | null {
  if (!baseUrl) return null
  try {
    const url = new URL(link)
    const base = new URL(baseUrl)
    const prefix = base.pathname.replace(/\/+$/, '') + '/'
    if (
      url.protocol !== 'https:' ||
      url.origin !== base.origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.startsWith(prefix)
    ) {
      return null
    }
    const slug = url.pathname.slice(prefix.length).replace(/\/$/, '')
    return ROOM_SLUG.test(slug) ? slug : null
  } catch {
    return null
  }
}

interface VisioRoomDialogProps {
  slug: string
  url: string
  platformURL: string
  idToken: string
  accessToken: string
  displayName: string
  onClose: () => void
}

function VisioRoomDialog({
  slug,
  url,
  platformURL,
  idToken,
  accessToken,
  displayName,
  onClose
}: VisioRoomDialogProps): ReactElement {
  const { t } = useI18n()
  const title = t('eventPreview.joinVideo')
  const titleId = useId()
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<
    'loading' | 'ready' | 'failed' | 'serviceUnavailable'
  >('loading')
  const failed = status === 'failed' || status === 'serviceUnavailable'

  useEffect(() => {
    if (!host) return

    let active = true
    let started: StartedIntent | undefined
    const entry = new AbortController()
    const fail = (reason: 'failed' | 'serviceUnavailable' = 'failed'): void => {
      if (!active) return
      active = false
      clearTimeout(timer)
      entry.abort()
      started?.stop()
      setStatus(reason)
    }
    const timer = setTimeout(fail, READY_TIMEOUT_MS)

    // The frame starts navigating as cozy-interapp inserts it. Delegate media
    // permissions before that insertion, as the Chat adapter does.
    const append = host.appendChild.bind(host)
    host.appendChild = <T extends Node>(node: T): T => {
      if (node instanceof HTMLIFrameElement) {
        node.allow =
          'clipboard-write; microphone; camera; autoplay; display-capture; fullscreen'
      }
      return append(node)
    }

    const openRoom = async (): Promise<void> => {
      const sdk = await ensureSdkSignedIn(platformURL, idToken)
      if (!active) return

      const origin = new URL(url).origin
      const { room, token } = await requestMeetRoomEntry({
        origin,
        slug,
        accessToken,
        displayName,
        signal: entry.signal
      })
      if (!active) return

      const intents = new Intents({ fetch: makeIntentFetch(sdk) })
      const intent = intents.create('OPEN', 'io.cozy.visio.rooms', {
        room,
        token,
        audio: false,
        video: false,
        displayName,
        filteredServices: service => new URL(service.href).origin === origin
      })
      const { attributes } = await intent
      if (!active) return
      if (!attributes.services?.length) {
        fail('serviceUnavailable')
        return
      }

      started = intent.start(host, {
        title,
        focus: false,
        onResize: () => {},
        onReadyToUse: () => {
          clearTimeout(timer)
          setStatus('ready')
        },
        onResult: result => {
          if (
            !active ||
            !result ||
            typeof result !== 'object' ||
            !('event' in result)
          )
            return
          if (result.event === 'error') fail()
          if (result.event === 'left') onClose()
        }
      })
      await started
      if (active) onClose()
    }

    void openRoom().catch(() => fail())
    return (): void => {
      clearTimeout(timer)
      entry.abort()
      Reflect.deleteProperty(host, 'appendChild')
      if (!active) return
      active = false
      try {
        started?.sendData({ leave: true })
      } catch {
        // The service may have already closed its frame.
      } finally {
        started?.stop()
      }
    }
  }, [
    accessToken,
    displayName,
    host,
    idToken,
    onClose,
    platformURL,
    slug,
    title,
    url
  ])

  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="lg"
      aria-labelledby={titleId}
    >
      <DialogContent
        className="u-pos-relative"
        sx={{ height: failed ? 'auto' : '70dvh', ...(failed && { pr: 7 }) }}
      >
        <Box component="span" id={titleId} sx={visuallyHidden}>
          {title}
        </Box>
        {failed && (
          <Box role="alert">
            {t(
              status === 'serviceUnavailable'
                ? 'eventPreview.visioServiceUnavailable'
                : 'eventPreview.joinVideoInlineFailed'
            )}
          </Box>
        )}
        {status === 'loading' && (
          <Box
            className="u-pos-absolute u-flex u-flex-items-center u-flex-justify-center"
            sx={{ inset: 0 }}
          >
            <CircularProgress aria-label={title} />
          </Box>
        )}
        <Box
          ref={setHost}
          className="u-pos-absolute"
          sx={{
            inset: 0,
            visibility: status === 'ready' ? 'visible' : 'hidden',
            '& > iframe': {
              display: 'block',
              width: '100%',
              height: '100%',
              border: 0
            }
          }}
        />
        <IconButton
          onClick={onClose}
          aria-label={t('actions.close')}
          className="u-pos-absolute"
          sx={{
            top: 1,
            right: 1,
            zIndex: 1,
            backgroundColor: 'background.paper'
          }}
        >
          <CloseIcon />
        </IconButton>
      </DialogContent>
      {failed && (
        <DialogActions>
          <Button
            component="a"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('eventPreview.openVideoInNewTab')}
          </Button>
        </DialogActions>
      )}
    </Dialog>
  )
}

export function PreviewVideoLink({
  meetingLink
}: {
  meetingLink: string
}): ReactElement {
  const platformURL = useAppSelector(selectPlatformURL)
  const tokens = useAppSelector(state => state.user.tokens)
  const idToken = tokens?.id_token
  const accessToken = tokens?.access_token
  const user = useAppSelector(state => state.user.userData)
  const [meeting, setMeeting] = useState<Omit<
    VisioRoomDialogProps,
    'onClose'
  > | null>(null)
  const close = useCallback(() => setMeeting(null), [])
  const baseUrl = resolveVisioTemplate(window.VIDEO_CONFERENCE_BASE_URL || '', {
    localpart: user?.email?.split('@')[0],
    workplaceFqdn: user?.workplaceFqdn,
    workplaceFqdnFallback: window.WORKPLACE_FQDN_FALLBACK
  })
  const slug = visioRoomFromLink(meetingLink, baseUrl)
  const displayName = (
    user?.name?.trim() ||
    user?.email?.split('@')[0] ||
    ''
  ).slice(0, 255)
  const openMeeting =
    window.VISIO_ROOM_INTENT_ENABLED === true &&
    slug &&
    platformURL &&
    idToken &&
    accessToken &&
    displayName
      ? (url: string): void =>
          setMeeting({
            slug,
            url,
            platformURL,
            idToken,
            accessToken,
            displayName
          })
      : undefined

  return (
    <>
      <VideoLink meetingLink={meetingLink} onJoin={openMeeting} />
      {meeting && <VisioRoomDialog {...meeting} onClose={close} />}
    </>
  )
}
