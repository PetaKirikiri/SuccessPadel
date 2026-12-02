const HalloweenNightPage = lazy(() => import('../surfaces/halloween/HalloweenNightPage'))
import { CoachesCommentPage } from './coaching/CoachesCommentPage'
import { lazy, Suspense } from 'react'
const StreamMatchPage = lazy(() => import('../features/streaming/StreamMatchPage').then(m => ({ default: m.StreamMatchPage })))
import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { Layout } from './Layout'
import { HomeCompetitionRedirect } from './HomeCompetitionRedirect'
import { ProtectedRoute } from './ProtectedRoute'
import { SetupNotice } from './SetupNotice'
import { useAuth } from '../hooks/useAuth'
import { useFriendlyGame } from '../hooks/useFriendlyGame'
import { canEditFriendlySession } from '../lib/friendlyGames'
import { CompetitionForm } from '../components/SetupCard/SetupCardEventForm'
import { FriendlyGameForm } from '../components/SetupCard/SetupCardSessionForm'
import { GameCardPlaySession } from '../foundation/play/GameCardPlaySession'
import { GamesHomePage } from '../components/InviteCard/GamesHomeSurface'
import { PublicSessionGate } from './PublicSessionGate'
import { PlayerProfileSurface } from './profile/PlayerProfileSurface'
import { AuthCallback } from './AuthCallback'
import { LineAuthCallback } from './LineAuthCallback'
import { LineAuthComplete } from './LineAuthComplete'
import { Login } from './Login'
import { ProfileRedirect } from './profile/ProfileRedirect'
import { ResetPassword } from './ResetPassword'
import { MembersPage } from './MembersPage'
import { CameraScoreTrackerShell } from '../components/CameraScoreTracker'
import { OfflineSoloCompetition } from '../surfaces/offline-competition/OfflineSoloCompetition'
const OpenDuoGuide = lazy(() => import('../surfaces/open-duo/OpenDuoGuide'))
const RainModePreview = lazy(() => import('../surfaces/rain-test/RainModePreview'))
const CoachingPage = lazy(() => import('../surfaces/coaching/CoachingPage'))
const ClinicPage = lazy(() => import('../surfaces/clinic/ClinicPage'))
const TacticsPage = lazy(() => import('../surfaces/tactics/TacticsPage'))
const Tactics3DRedirect = lazy(() => import('../surfaces/tactics/Tactics3DRedirect'))

function GestureScoreCourtLoading() {
  return <CameraScoreTrackerShell>{null}</CameraScoreTrackerShell>
}

const GestureScoreCourtRoute = lazy(() =>
  import('../components/CameraScoreTracker/CameraScoreTracker.logic').then((module) => ({
    default: module.GestureScoreCourtPage,
  })),
)

function GestureScoreCourtEntry() {
  return (
    <Suspense fallback={<GestureScoreCourtLoading />}>
      <GestureScoreCourtRoute />
    </Suspense>
  )
}

const ManualScoreCourtRoute = lazy(() =>
  import('../foundation/play/ManualScoreCourtSurface').then((module) => ({
    default: module.ManualScoreCourtPage,
  })),
)

const ClickerScoreboardRoute = lazy(() =>
  import('../components/CameraScoreTracker/ClickerScoreboardPage').then(module => ({ default: module.ClickerScoreboardPage })),
)

const GestureScorePadRoute = lazy(() =>
  import('../components/CameraScoreTracker/CameraScoreTrackerPractice').then((module) => ({
    default: module.GestureScorePadPage,
  })),
)

function AdminRoute({ children }: { children: React.ReactNode }) {
  return <ProtectedRoute>{children}</ProtectedRoute>
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { profile, loading, user } = useAuth()
  if (loading || (user && !profile)) {
    return <p className="game-subtle p-4 text-center">Loading…</p>
  }
  if (!profile?.is_admin) return <Navigate to="/competition" replace />
  return children
}

function FriendlySessionEditRoute() {
  const { id } = useParams()
  const { profile, loading, user } = useAuth()
  const { game, loading: gameLoading } = useFriendlyGame(id)
  const isAdmin = Boolean(profile?.is_admin)

  if (loading || (user && !profile) || gameLoading) {
    return <p className="game-subtle p-4 text-center">Loading…</p>
  }
  if (!id || !game) return <Navigate to="/friendly" replace />
  if (!canEditFriendlySession(game, user?.id, isAdmin)) {
    return <Navigate to={`/friendly/${id}`} replace />
  }
  return <FriendlyGameForm />
}

function MainAppRoutes() {
  return (
    <Routes>
      <Route path="/open-duo" element={<Suspense fallback={null}><OpenDuoGuide /></Suspense>} />
      <Route path="/rain-mode" element={<Suspense fallback={null}><RainModePreview /></Suspense>} />
      <Route path="/rain-test" element={<Navigate to="/rain-mode" replace />} />
      <Route path="/offline-tonight" element={<OfflineSoloCompetition />} />
      <Route path="/login/login" element={<Navigate to="/login" replace />} />
      <Route path="/link" element={null} />
      <Route
        path="/login"
        element={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <Login />
          </div>
        }
      />
      <Route
        path="/auth/callback"
        element={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <AuthCallback />
          </div>
        }
      />
      <Route
        path="/auth/line/callback"
        element={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <LineAuthCallback />
          </div>
        }
      />
      <Route
        path="/auth/line/complete"
        element={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <LineAuthComplete />
          </div>
        }
      />
      <Route
        path="/auth/reset-password"
        element={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <ResetPassword />
          </div>
        }
      />
      <Route path="/clicker-scoreboard" element={<Navigate to="/score" replace />} />
      <Route path="/score" element={<Suspense fallback={null}><ClickerScoreboardRoute /></Suspense>} />
      <Route
        path="/gesture-score-pad"
        element={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <Suspense fallback={<p className="game-subtle p-4 text-center">Loading…</p>}>
              <GestureScorePadRoute />
            </Suspense>
          </div>
        }
      />
      <Route path="/gesture-score-test" element={<Navigate to="/gesture-score-pad" replace />} />
      <Route path="/dev/gesture-score-test" element={<Navigate to="/gesture-score-pad" replace />} />
      <Route
        element={
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <Layout />
          </div>
        }
      >
        <Route index element={<HomeCompetitionRedirect />} />
        <Route path="friendly" element={<GamesHomePage mode="friendly" />} />
        <Route path="friendly/new" element={<FriendlyGameForm />} />
        <Route
          path="friendly/:id/edit"
          element={
            <AdminRoute>
              <FriendlySessionEditRoute />
            </AdminRoute>
          }
        />
        <Route
          path="friendly/:id/games/:gameNumber/courts/:courtSlug/manual-score"
          element={
            <Suspense fallback={null}>
              <ManualScoreCourtRoute />
            </Suspense>
          }
        />
        <Route
          path="friendly/:id/games/:gameNumber/courts/:courtSlug/clicker-scoreboard"
          element={<GestureScoreCourtEntry />}
        />
        <Route
          path="friendly/:id/games/:gameNumber/courts/:courtSlug/gesture-score"
          element={<GestureScoreCourtEntry />}
        />
        <Route
          path="friendly/:id/games/:gameNumber/clicker-scoreboard"
          element={<GestureScoreCourtEntry />}
        />
        <Route
          path="friendly/:id/games/:gameNumber/gesture-score"
          element={<GestureScoreCourtEntry />}
        />
        <Route path="friendly/:id" element={<GameCardPlaySession />} />
        <Route
          path="competitions/:id/games/:gameNumber/courts/:courtId/clicker-scoreboard"
          element={<GestureScoreCourtEntry />}
        />
        <Route
          path="competitions/:id/games/:gameNumber/courts/:courtId/gesture-score"
          element={<GestureScoreCourtEntry />}
        />
        <Route
          path="competitions/:id/games/:gameNumber/clicker-scoreboard"
          element={<GestureScoreCourtEntry />}
        />
        <Route
          path="competitions/:id/games/:gameNumber/gesture-score"
          element={<GestureScoreCourtEntry />}
        />
        <Route path="stream" element={<Suspense fallback={null}><StreamMatchPage /></Suspense>} />
        <Route path="competitions/:id/stream" element={<Suspense fallback={null}><StreamMatchPage /></Suspense>} />
        <Route path="competition" element={<GamesHomePage mode="competitive" />} />
        <Route path="competitive" element={<GamesHomePage mode="competitive" />} />
        <Route path="c/:inviteCode" element={<GamesHomePage mode="competitive" />} />
        <Route path="competitions" element={<Navigate to="/competition" replace />} />
        <Route path="coaches-comment" element={<CoachesCommentPage />} />
        <Route path="players/:playerId" element={<PlayerProfileSurface />} />
        <Route path="rankings" element={<MembersPage view="rankings" />} />
        <Route
          path="members"
          element={<MembersPage />}
        />
        <Route
          path="competitions/:id/edit"
          element={
            <AdminRoute>
              <AdminOnly>
                <CompetitionForm />
              </AdminOnly>
            </AdminRoute>
          }
        />
        <Route path="competitions/:id" element={<PublicSessionGate />} />
        <Route
          path="profile"
          element={
            <ProtectedRoute>
              <ProfileRedirect />
            </ProtectedRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function AppFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-shell flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <SetupNotice />
      {children}
    </div>
  )
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/coaching" element={<Suspense fallback={null}><CoachingPage /></Suspense>} />
      <Route path="/halloween" element={<Suspense fallback={null}><HalloweenNightPage /></Suspense>} />
      <Route path="/clinic" element={<Suspense fallback={null}><ClinicPage /></Suspense>} />
      <Route path="/coaching/clinic" element={<Navigate to="/clinic" replace />} />
      <Route path="/tactics" element={<Suspense fallback={null}><Tactics3DRedirect /></Suspense>} />
      <Route path="/tactics-2d" element={<Suspense fallback={null}><TacticsPage /></Suspense>} />
      <Route
        path="/competitions/new"
        element={
          <AppFrame>
            <Layout />
          </AppFrame>
        }
      >
        <Route
          index
          element={
            <AdminRoute>
              <AdminOnly>
                <CompetitionForm />
              </AdminOnly>
            </AdminRoute>
          }
        />
      </Route>
      <Route
        path="*"
        element={
          <AppFrame>
            <MainAppRoutes />
          </AppFrame>
        }
      />
    </Routes>
  )
}
