import { Routes } from '@angular/router';
import { authGuard, guestOnlyGuard } from './core/guards/auth.guard';
import { adminGuard } from './core/guards/admin.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./features/home/home.component').then((m) => m.HomeComponent),
    title: 'Pession — Home',
  },
  {
    path: 'login',
    loadComponent: () => import('./features/auth/login/login.component').then((m) => m.LoginComponent),
    canActivate: [guestOnlyGuard],
    title: 'Sign In',
    data: { fullscreen: true },
  },
  {
    path: 'guide',
    loadComponent: () => import('./features/guide/guide.component').then((m) => m.GuideComponent),
    title: 'Pession — Hướng dẫn sử dụng',
    // No guard — a prospective user should be able to read this before ever signing in.
  },
  {
    path: 'skills',
    loadComponent: () =>
      import('./features/skills-guide/skills-guide.component').then((m) => m.SkillsGuideComponent),
    title: 'Pession — Bộ kỹ năng eFootball',
  },
  {
    path: 'tournaments',
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/tournament/tournament-list/tournament-list.component').then(
            (m) => m.TournamentListComponent
          ),
      },
      {
        path: 'create',
        loadComponent: () =>
          import('./features/tournament/tournament-form/tournament-form.component').then(
            (m) => m.TournamentFormComponent
          ),
        canActivate: [authGuard, adminGuard],
        data: { fullscreen: true },
      },
      {
        path: ':id',
        loadComponent: () =>
          import('./features/tournament/tournament-detail/tournament-detail-host.component').then(
            (m) => m.TournamentDetailHostComponent
          ),
      },
      {
        path: ':id/edit',
        loadComponent: () =>
          import('./features/tournament/tournament-form/tournament-form.component').then(
            (m) => m.TournamentFormComponent
          ),
        canActivate: [authGuard, adminGuard],
        data: { fullscreen: true },
      },
    ],
  },
  {
    path: 'hall-of-fame',
    loadComponent: () =>
      import('./features/hall-of-fame/hall-of-fame.component').then((m) => m.HallOfFameComponent),
    title: 'Hall of Fame',
  },
  {
    path: 'ranking',
    loadComponent: () => import('./features/ranking/ranking.component').then((m) => m.RankingComponent),
    title: 'Ranking',
  },
  {
    path: 'players/:key',
    loadComponent: () =>
      import('./features/players/player-profile.component').then((m) => m.PlayerProfileComponent),
  },
  {
    path: 'head-to-head',
    loadComponent: () =>
      import('./features/players/head-to-head-page.component').then((m) => m.HeadToHeadPageComponent),
  },
  {
    path: 'matches/:id/result',
    loadComponent: () =>
      import('./features/results/result-entry/result-entry.component').then((m) => m.ResultEntryComponent),
    // Any signed-in member, not just admins — a team manager may also enter/edit results for
    // their own team's matches. ResultEntryComponent itself checks admin-or-manager-of-either-team
    // and shows an access-denied state otherwise; firestore.rules (`matches` update rule) is the
    // real enforcement either way.
    canActivate: [authGuard],
    data: { fullscreen: true },
  },
  {
    path: 'history',
    loadComponent: () =>
      import('./features/activity-log/activity-log.component').then((m) => m.ActivityLogComponent),
    // Any signed-in member, not just admins — an admin sees the full "/history" audit trail, a
    // regular member sees only their own personal feed (see ActivityLogComponent/getMine()).
    canActivate: [authGuard],
  },
  {
    path: 'polls',
    canActivate: [authGuard],
    children: [
      {
        path: '',
        loadComponent: () => import('./features/polls/poll-list/poll-list.component').then((m) => m.PollListComponent),
        title: 'Polls',
      },
      {
        path: 'create',
        loadComponent: () => import('./features/polls/poll-form/poll-form.component').then((m) => m.PollFormComponent),
        canActivate: [adminGuard],
        data: { fullscreen: true },
      },
      {
        path: ':id',
        loadComponent: () => import('./features/polls/poll-detail/poll-detail.component').then((m) => m.PollDetailComponent),
      },
    ],
  },
  {
    path: 'profile',
    loadComponent: () => import('./features/profile/profile.component').then((m) => m.ProfileComponent),
    canActivate: [authGuard],
  },
  {
    path: 'members',
    loadComponent: () => import('./features/members/members-page.component').then((m) => m.MembersPageComponent),
    canActivate: [authGuard, adminGuard],
  },
  {
    path: 'telegram',
    loadComponent: () =>
      import('./features/telegram/telegram-settings.component').then((m) => m.TelegramSettingsComponent),
    canActivate: [authGuard, adminGuard],
  },
  {
    path: 'ccaf',
    loadComponent: () => import('./features/ccaf/ccaf-quiz.component').then((m) => m.CcafQuizComponent),
    canActivate: [authGuard, adminGuard],
    title: 'Ôn thi CCAF',
  },
  {
    // Second question bank, same component; route data picks the bank (see CcafQuizComponent).
    path: 'ccaf/2',
    loadComponent: () => import('./features/ccaf/ccaf-quiz.component').then((m) => m.CcafQuizComponent),
    canActivate: [authGuard, adminGuard],
    data: { bank: 2 },
    title: 'Ôn thi CCAF · Bộ 2',
  },
  {
    // Mock exam (timed, random draw) for each bank — see CcafExamComponent.
    path: 'ccaf/thi',
    loadComponent: () => import('./features/ccaf/ccaf-exam.component').then((m) => m.CcafExamComponent),
    canActivate: [authGuard, adminGuard],
    title: 'Thi thử CCAF',
  },
  {
    path: 'ccaf/2/thi',
    loadComponent: () => import('./features/ccaf/ccaf-exam.component').then((m) => m.CcafExamComponent),
    canActivate: [authGuard, adminGuard],
    data: { bank: 2 },
    title: 'Thi thử CCAF · Bộ 2',
  },
  { path: 't/:id', redirectTo: 'tournaments/:id' },
  { path: '**', redirectTo: '' },
];
