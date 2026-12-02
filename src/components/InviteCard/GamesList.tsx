import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { DeleteConfirm } from '../../shared/Modal/DeleteConfirm'
import { IconAdd } from '../../shared/Button/ButtonIcons'
import { IconHubCurrent, IconHubPast, shellTabClass } from '../../shared/NavBar/ShellTabIcons'
import { useGamesGenderFilter } from '../../contexts/GamesGenderFilterContext'
import { useAuth } from '../../hooks/useAuth'
import type { CompetitionRow } from '../../hooks/useCompetitions'
import { useLineClientProfile } from '../../hooks/useLineClientProfile'
import { useTranslation } from '../../hooks/useTranslation'
import type { TranslateFn } from '../../i18n'
import { competitionIsPast } from '../../lib/competitionListCard'
import { selectInvitedCompetition } from '../../lib/competitionInviteLink'
import { canEditFriendlySession, splitFriendlyGames, type FriendlyGameRecord } from '../../lib/friendlyGames'
import { deleteFriendlySession } from '../../lib/friendlyServer'
import { friendlyDivisionLabels } from '../../lib/friendlyGameDisplay'
import { matchesGamesGenderFilter, genderFilterLabel } from '../../lib/gamesGenderFilter'
import { useCompetitionHubRows } from '../../hooks/useCompetitionHubRows'
import { useFriendlyHubGames } from '../../hooks/useFriendlyHubGames'
import { InviteCardCarousel } from './InviteCardCarousel'
import { InviteGameCard } from './InviteCard.logic'
import { GamesHubEmpty, GamesHubLoading } from './GamesHubView'

export type GamesListTab = 'current' | 'past'

type SharedProps = {
  loading?: boolean
  past?: boolean
  isAdmin?: boolean
  listTab?: GamesListTab
  showListTabs?: boolean
}

type FriendlyProps = SharedProps & {
  mode: 'friendly'
  games?: FriendlyGameRecord[]
  onRefresh?: () => void
}

type CompetitiveProps = SharedProps & {
  mode: 'competitive'
  competitionId?: string | null
  thisWeek?: boolean
  rows?: CompetitionRow[]
  error?: string | null
  userId?: string
  onRefresh?: () => void
}

type Props = FriendlyProps | CompetitiveProps

export function splitCompetitionRows(rows: CompetitionRow[], now = Date.now()) {
  const current: CompetitionRow[] = []
  const past: CompetitionRow[] = []
  for (const row of rows) {
    if (competitionIsPast(row, now)) past.push(row)
    else current.push(row)
  }
  past.sort((a, b) => {
    const ta = Date.parse(a.competition_started_at ?? a.starts_at ?? '')
    const tb = Date.parse(b.competition_started_at ?? b.starts_at ?? '')
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0)
  })
  return { currentRows: current, pastRows: past }
}

function ListTabs({
  tab,
  onTab,
  currentCount,
  pastCount,
  t,
}: {
  tab: GamesListTab
  onTab: (t: GamesListTab) => void
  currentCount: number
  pastCount: number
  t: TranslateFn
}) {
  return (
    <div className="game-dock-inner">
      <button
        type="button"
        onClick={() => onTab('current')}
        className={shellTabClass(tab === 'current', 'competition')}
      >
        <IconHubCurrent />
        <span className="truncate text-xs leading-tight md:text-sm">
          {t('competition.currentGames')}
          {currentCount > 0 ? ` (${currentCount})` : ''}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onTab('past')}
        className={shellTabClass(tab === 'past', 'rank')}
      >
        <IconHubPast />
        <span className="truncate text-xs leading-tight md:text-sm">
          {t('competition.pastGames')}
          {pastCount > 0 ? ` (${pastCount})` : ''}
        </span>
      </button>
    </div>
  )
}

export function GamesList(props: Props) {
  if (props.mode === 'friendly') {
    return <FriendlyGamesListBody {...props} />
  }
  return <CompetitiveGamesListBody {...props} />
}

function FriendlyGamesListBody({
  games: gamesProp,
  loading: loadingProp = false,
  past = false,
  isAdmin = false,
  onRefresh: onRefreshProp,
}: FriendlyProps) {
  const selfFetch = gamesProp === undefined
  const hub = useFriendlyHubGames(selfFetch)
  const allGames = gamesProp ?? hub.games
  const loading = selfFetch ? hub.loading : loadingProp
  const onRefresh = onRefreshProp ?? (selfFetch ? () => void hub.refresh() : undefined)
  const games = useMemo(() => {
    const { currentGames, pastGames } = splitFriendlyGames(allGames)
    return past ? pastGames : currentGames
  }, [allGames, past])
  const { t } = useTranslation()
  const { user, profile } = useAuth()
  const lineClient = useLineClientProfile()
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<FriendlyGameRecord | null>(null)
  const headerAvatar = profile?.avatar_url ?? lineClient.pictureUrl ?? null
  const genderFilter = useGamesGenderFilter()
  const filteredGames = useMemo(() => {
    if (!genderFilter) return games
    return games.filter((game) =>
      matchesGamesGenderFilter(friendlyDivisionLabels(game).gender, genderFilter),
    )
  }, [games, genderFilter])

  const confirmDelete = async () => {
    if (!pendingDelete) return
    const game = pendingDelete
    setDeleteBusyId(game.id)
    setDeleteError(null)
    const err = await deleteFriendlySession(game.id)
    setDeleteBusyId(null)
    if (err) {
      setDeleteError(err)
      return
    }
    setPendingDelete(null)
    onRefresh?.()
  }

  if (loading) return <GamesHubLoading />

  if (filteredGames.length === 0) {
    return (
      <GamesHubEmpty>
        <p className="text-brand-muted">
          {genderFilter
            ? t('competition.noGamesForGender', {
                gender: genderFilterLabel(genderFilter, t),
              })
            : past
              ? t('competition.noPastGames')
              : t('competition.noCurrentGames')}
        </p>
        {!past && !isAdmin && games.length === 0 ? (
          <p className="text-xs text-brand-muted">{t('competition.checkBackHint')}</p>
        ) : null}
      </GamesHubEmpty>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {selfFetch && hub.error ? (
        <p className="mb-2 shrink-0 text-xs text-red-600">{hub.error}</p>
      ) : null}
      {deleteError ? <p className="mb-2 shrink-0 text-xs text-red-600">{deleteError}</p> : null}
      <InviteCardCarousel className="min-h-0 flex-1">
        {filteredGames.map((game) => (
          <li key={game.id} className="invite-card-carousel-item">
            <InviteGameCard
              kind="friendly"
              game={game}
              to={`/friendly/${game.id}`}
              currentUserId={user?.id}
              currentUserAvatarUrl={headerAvatar}
              isAdmin={isAdmin}
              onDelete={
                canEditFriendlySession(game, user?.id, isAdmin)
                  ? () => setPendingDelete(game)
                  : undefined
              }
              deleteBusy={deleteBusyId === game.id}
              className={deleteBusyId === game.id ? 'pointer-events-none opacity-60' : ''}
            />
          </li>
        ))}
      </InviteCardCarousel>
      {pendingDelete ? (
        <DeleteConfirm
          title={pendingDelete.title}
          busy={deleteBusyId === pendingDelete.id}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      ) : null}
    </div>
  )
}

function CompetitiveGamesListBody({
  rows: rowsProp,
  loading: loadingProp,
  error: errorProp,
  isAdmin,
  userId,
  onRefresh: onRefreshProp,
  listTab,
  showListTabs = true,
  competitionId = null,
  thisWeek = false,
}: CompetitiveProps) {
  const selfFetch = rowsProp === undefined
  const hub = useCompetitionHubRows(selfFetch)
  const rows = rowsProp ?? hub.rows
  const loading = selfFetch ? hub.loading : (loadingProp ?? false)
  const error = selfFetch ? hub.error : errorProp
  const onRefresh = onRefreshProp ?? (selfFetch ? () => void hub.refresh() : undefined)
  const { t } = useTranslation()
  const [internalTab, setInternalTab] = useState<GamesListTab>('current')
  const didDefaultTab = useRef(false)

  const { currentRows, pastRows } = useMemo(() => splitCompetitionRows(rows), [rows])

  const tab = listTab ?? internalTab
  const genderFilter = useGamesGenderFilter()
  const visibleRows = useMemo(() => {
    if (tab === 'past') return pastRows
    if (!thisWeek) return currentRows
    // Bangkok is UTC+7 throughout the year. Use local calendar dates for the week.
    const today = new Date(Date.now() + 7 * 3600000)
    today.setUTCHours(0, 0, 0, 0)
    today.setUTCDate(today.getUTCDate() - (today.getUTCDay() + 6) % 7)
    const monday = today.getTime()
    const nextMonday = monday + 7 * 86400000
    return rows.filter(row => {
      const start = row.starts_at
        ? Date.parse(row.starts_at) + 7 * 3600000
        : Date.parse(row.starts_on ?? '')
      return start >= monday && start < nextMonday
    }).sort((a, b) => (a.starts_at ?? a.starts_on ?? '').localeCompare(b.starts_at ?? b.starts_on ?? ''))
  }, [tab, thisWeek, currentRows, pastRows, rows])
  const filteredRows = useMemo(() => {
    if (competitionId !== null) return selectInvitedCompetition(rows, competitionId)
    if (!genderFilter) return visibleRows
    return visibleRows.filter((row) => matchesGamesGenderFilter(row.gender, genderFilter))
  }, [rows, competitionId, visibleRows, genderFilter])

  useEffect(() => {
    if (!showListTabs || loading || didDefaultTab.current) return
    didDefaultTab.current = true
    if (currentRows.length === 0 && pastRows.length > 0) setInternalTab('past')
  }, [showListTabs, loading, currentRows.length, pastRows.length])

  const listClass = showListTabs ? 'space-y-3' : 'flex min-h-0 flex-1 flex-col'

  return (
    <div className={listClass}>
      {showListTabs ? (
        <ListTabs
          tab={tab}
          onTab={setInternalTab}
          currentCount={currentRows.length}
          pastCount={pastRows.length}
          t={t}
        />
      ) : null}

      {error && <p className="px-1 text-center text-xs text-red-600">{error}</p>}

      {loading ? (
        showListTabs ? (
          <p className="py-6 text-center text-xs text-brand-muted">{t('common.loading')}</p>
        ) : (
          <GamesHubLoading />
        )
      ) : competitionId !== null && filteredRows.length === 0 ? (
        <GamesHubEmpty><p>{t('common.notFound')}</p></GamesHubEmpty>
      ) : filteredRows.length === 0 ? (
        showListTabs ? (
          <div className="game-card space-y-2 px-4 py-5 text-center">
            <p className="text-sm text-brand-text">
              {genderFilter
                ? t('competition.noGamesForGender', {
                    gender: genderFilterLabel(genderFilter, t),
                  })
                : tab === 'past'
                  ? t('competition.noPastGames')
                  : t('competition.noCurrentGames')}
            </p>
            {tab === 'current' && isAdmin ? (
              <>
                <Link to="/competitions/new" className="brand-btn px-6 py-2">
                  <IconAdd />
                  {t('competition.addCompetition')}
                </Link>
                <p className="text-xs text-brand-muted">{t('competition.tapPlusHint')}</p>
              </>
            ) : tab === 'current' ? (
              <p className="text-xs text-brand-muted">{t('competition.checkBackHint')}</p>
            ) : null}
          </div>
        ) : (
          <GamesHubEmpty>
            <p>
              {genderFilter
                ? t('competition.noGamesForGender', {
                    gender: genderFilterLabel(genderFilter, t),
                  })
                : tab === 'past'
                  ? t('competition.noPastGames')
                  : t('competition.noCurrentGames')}
            </p>
            {tab === 'current' && isAdmin ? (
              <>
                <Link to="/competitions/new" className="brand-btn px-6 py-2">
                  <IconAdd />
                  {t('competition.addCompetition')}
                </Link>
                <p className="text-xs text-brand-muted">{t('competition.tapPlusHint')}</p>
              </>
            ) : tab === 'current' ? (
              <p className="text-xs text-brand-muted">{t('competition.checkBackHint')}</p>
            ) : null}
          </GamesHubEmpty>
        )
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <InviteCardCarousel className="min-h-0 flex-1">
            {filteredRows.map((row) => (
              <li key={row.id} className="invite-card-carousel-item">
              <InviteGameCard
                kind="competition"
                row={row}
                isAdmin={isAdmin}
                userId={userId}
                onRefresh={onRefresh ? () => void onRefresh() : undefined}
              />
            </li>
            ))}
          </InviteCardCarousel>
        </div>
      )}
    </div>
  )
}
