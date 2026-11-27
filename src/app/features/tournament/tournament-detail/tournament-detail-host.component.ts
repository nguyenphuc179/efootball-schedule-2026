import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { UiVersionService } from '../../../core/services/ui-version.service';
import { TournamentDetailComponent } from './tournament-detail.component';
import { TournamentDetailV2Component } from './tournament-detail-v2.component';

/**
 * `/tournaments/:id` — shows the old or the new detail page, per the user's pick in the account
 * menu (UiVersionService). Switching swaps them in place: same URL, same data.
 */
@Component({
  selector: 'app-tournament-detail-host',
  standalone: true,
  imports: [TournamentDetailComponent, TournamentDetailV2Component],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ui.isV2()) {
      <app-tournament-detail-v2 />
    } @else {
      <app-tournament-detail />
    }
  `,
})
export class TournamentDetailHostComponent {
  ui = inject(UiVersionService);
}
