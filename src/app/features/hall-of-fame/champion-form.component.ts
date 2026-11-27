import { ChangeDetectionStrategy, Component, Inject, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { ChampionService } from './champion.service';
import { TournamentService } from '../tournament/tournament.service';
import { MemberService } from '../members/member.service';
import { ImageUrlFieldComponent } from '../../shared/components/image-url-field/image-url-field.component';
import { AppSelectComponent, AppSelectOption } from '../../shared/components/app-select/app-select.component';
import { IMAGE_SRC_PATTERN, isImageSrc } from '../../shared/utils/image-url.util';
import { Champion, ChampionKind } from '../../models/champion.model';
import { AppUser, userDisplayName } from '../../models/user.model';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

export interface ChampionFormDialogData {
  champion?: Champion;
  nextSeason?: number;
  /** Which kind a NEW entry is (ignored when editing — the entry's own kind wins). */
  kind?: ChampionKind;
}

/** Add / edit a Hall of Fame champion. Poster is an external image URL (Spark plan — no upload). */
@Component({
  selector: 'app-champion-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, MatDialogModule, ImageUrlFieldComponent, AppSelectComponent, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-dvh w-full flex flex-col bg-white">
      <div class="flex items-center justify-between h-14 px-4 border-b border-gray-100">
        <button class="w-9 h-9 flex items-center justify-center" (click)="dialogRef.close()">
          <span class="material-icons">close</span>
        </button>
        <h1 class="font-semibold">{{ (isTeam ? (data.champion ? 'CHAMPION_FORM.EDIT_TEAM_TITLE' : 'CHAMPION_FORM.ADD_TEAM_TITLE') : (data.champion ? 'CHAMPION_FORM.EDIT_TITLE' : 'CHAMPION_FORM.ADD_TITLE')) | translate }}</h1>
        <button class="text-primary-600 font-semibold disabled:text-gray-300" [disabled]="form.invalid || isSaving()" (click)="save()">
          {{ (isSaving() ? 'COMMON.SAVING' : 'COMMON.SAVE') | translate }}
        </button>
      </div>

      <form [formGroup]="form" class="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
        <div class="flex flex-col items-center gap-2">
          <div class="rounded-2xl bg-surface-muted flex items-center justify-center overflow-hidden" [class]="isTeam ? 'w-full max-w-sm min-h-24' : 'w-40 h-40'">
            @if (preview()) {
              <img [src]="preview()" [alt]="'CHAMPION_FORM.POSTER' | translate" [class]="isTeam ? 'block w-full h-auto' : 'w-full h-full object-cover'" (error)="imgError.set(true)" />
            } @else {
              <span class="material-icons text-5xl text-gray-300">emoji_events</span>
            }
          </div>
        </div>

        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium text-gray-600">{{ (isTeam ? 'CHAMPION_FORM.TEAM_PHOTO' : 'CHAMPION_FORM.POSTER') | translate }}</span>
          <app-image-url-field [control]="form.controls.imageUrl" (changed)="imgError.set(false)" />
          @if (form.controls.imageUrl.invalid && form.controls.imageUrl.value) {
            <span class="text-xs text-red-500">{{ 'TEAM_FORM.LOGO_INVALID' | translate }}</span>
          } @else if (imgError() && form.controls.imageUrl.value) {
            <span class="text-xs text-red-500">{{ 'TEAM_FORM.LOGO_LOAD_ERROR' | translate }}</span>
          }
        </label>

        <div [class]="isTeam ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-2 gap-3'">
          <label class="flex flex-col gap-1">
            <span class="text-sm font-medium text-gray-600">{{ 'CHAMPION_FORM.SEASON' | translate }}</span>
            <input class="input-field" type="number" min="1" formControlName="season" />
          </label>
          @if (!isTeam) {
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium text-gray-600">{{ 'CHAMPION_FORM.CLUB' | translate }}</span>
              <input class="input-field" formControlName="club" placeholder="Netherland" />
            </label>
          }
        </div>

        @if (!isTeam) {
        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium text-gray-600">{{ 'CHAMPION_FORM.MANAGER' | translate }} <span class="text-gray-400">({{ 'TEAM_FORM.OPTIONAL' | translate }})</span></span>
          <app-select [control]="form.controls.managerUid" [options]="managerSelectOptions()" (valueChange)="onManagerChange($event)" />
          <span class="text-xs text-gray-400">{{ 'CHAMPION_FORM.MANAGER_HINT' | translate }}</span>
        </label>
        }

        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium text-gray-600">{{ (isTeam ? 'CHAMPION_FORM.TEAM_NAME' : 'CHAMPION_FORM.PLAYER_NAME') | translate }}</span>
          <input class="input-field" formControlName="playerName" [placeholder]="isTeam ? 'TEAM RỒNG VÀNG' : 'LÊ TÙNG DƯƠNG'" />
        </label>

        @if (isTeam) {
          <label class="flex flex-col gap-1">
            <span class="text-sm font-medium text-gray-600">{{ 'CHAMPION_FORM.MEMBERS' | translate }} <span class="text-gray-400">({{ 'TEAM_FORM.OPTIONAL' | translate }})</span></span>
            <textarea class="input-field" rows="4" formControlName="members" placeholder="Dương&#10;Phúc&#10;Huy"></textarea>
            <span class="text-xs text-gray-400">{{ 'CHAMPION_FORM.MEMBERS_HINT' | translate }}</span>
          </label>
        }

        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium text-gray-600">{{ 'CHAMPION_FORM.TOURNAMENT' | translate }} <span class="text-gray-400">({{ 'TEAM_FORM.OPTIONAL' | translate }})</span></span>
          <app-select [control]="form.controls.tournamentId" [options]="tournamentSelectOptions()" />
        </label>
      </form>
    </div>
  `,
})
export class ChampionFormComponent {
  private fb = inject(FormBuilder);
  private championService = inject(ChampionService);
  private tournamentService = inject(TournamentService);
  private memberService = inject(MemberService);
  private translate = inject(TranslateService);

  /** A team champion (landscape photo, member list) rather than an individual one. */
  readonly isTeam = (this.data.champion?.kind ?? this.data.kind) === 'team';

  isSaving = signal(false);
  imgError = signal(false);

  tournaments = this.tournamentService.all;

  private members = toSignal(this.memberService.streamMembers(), { initialValue: [] as AppUser[] });
  activeMembers = computed(() =>
    this.members()
      .filter((m) => !m.disabled)
      .map((m) => ({ uid: m.uid, name: userDisplayName(m, m.uid) }))
      .sort((a, b) => a.name.localeCompare(b.name))
  );

  form = this.fb.nonNullable.group({
    season: [this.data.champion?.season ?? this.data.nextSeason ?? 1, [Validators.required, Validators.min(1)]],
    managerUid: [this.data.champion?.managerUid ?? ''],
    playerName: [this.data.champion?.playerName ?? '', Validators.required],
    club: [this.data.champion?.club ?? '', this.isTeam ? [] : [Validators.required]],
    members: [(this.data.champion?.members ?? []).join('\n')],
    imageUrl: [this.data.champion?.imageUrl ?? '', [Validators.required, Validators.pattern(IMAGE_SRC_PATTERN)]],
    tournamentId: [this.data.champion?.tournamentId ?? ''],
  });

  /** Plain methods (not `computed`s) so `translate.instant()` re-runs on every check and stays in
   *  the current language — this template also uses the `translate` pipe elsewhere, which marks
   *  this OnPush component dirty on a language switch. */
  managerSelectOptions(): AppSelectOption[] {
    return [
      { value: '', label: this.translate.instant('CHAMPION_FORM.NO_MANAGER_OPTION') },
      ...this.activeMembers().map((m) => ({ value: m.uid, label: m.name })),
    ];
  }

  tournamentSelectOptions(): AppSelectOption[] {
    return [
      { value: '', label: this.translate.instant('CHAMPION_FORM.NONE_OPTION') },
      ...this.tournaments().map((t) => ({ value: t.id, label: t.name })),
    ];
  }

  /** Picking a manager pre-fills the player name as a convenience — only when it's still empty,
   *  so it never clobbers a name the admin already typed/customised. */
  onManagerChange(uid: string): void {
    if (!uid) return;
    const member = this.activeMembers().find((m) => m.uid === uid);
    if (member && !this.form.controls.playerName.value.trim()) {
      this.form.controls.playerName.setValue(member.name);
    }
  }

  private value = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });

  preview = computed(() => {
    const url = (this.value()?.imageUrl ?? '').trim();
    return isImageSrc(url) && !this.imgError() ? url : null;
  });

  constructor(
    public dialogRef: MatDialogRef<ChampionFormComponent, boolean>,
    @Inject(MAT_DIALOG_DATA) public data: ChampionFormDialogData
  ) {}

  async save(): Promise<void> {
    if (this.form.invalid) return;
    this.isSaving.set(true);
    try {
      const raw = this.form.getRawValue();
      const draft = {
        season: Number(raw.season),
        managerUid: this.isTeam ? null : raw.managerUid || null,
        playerName: raw.playerName.trim(),
        club: this.isTeam ? '' : raw.club.trim(),
        kind: (this.isTeam ? 'team' : 'individual') as ChampionKind,
        members: this.isTeam ? [...new Set(raw.members.split(/[\n,]/).map((m) => m.trim()).filter(Boolean))] : null,
        imageUrl: raw.imageUrl.trim(),
        tournamentId: raw.tournamentId || null,
      };
      if (this.data.champion) {
        await this.championService.update(this.data.champion.id, draft);
      } else {
        await this.championService.create(draft);
      }
      this.dialogRef.close(true);
    } finally {
      this.isSaving.set(false);
    }
  }
}
