import { ChangeDetectionStrategy, Component, Inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

export interface ConfirmDialogData {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Optional tick box under the message. The dialog writes the final state back into
   *  `checkbox.checked`, so the caller reads it from its own data object after close. */
  checkbox?: { label: string; checked: boolean };
}

@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  imports: [MatDialogModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title class="font-semibold">{{ data.title }}</h2>
    <mat-dialog-content class="text-gray-600">
      {{ data.message }}
      @if (data.checkbox; as cb) {
        <label class="flex items-start gap-2 mt-4 text-sm text-gray-700 cursor-pointer">
          <input
            type="checkbox"
            class="w-4 h-4 mt-0.5 shrink-0 accent-primary-500"
            [checked]="cb.checked"
            (change)="cb.checked = $any($event.target).checked"
          />
          <span>{{ cb.label }}</span>
        </label>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end" class="!px-4 !pb-4">
      <button class="btn-secondary mr-2" (click)="dialogRef.close(false)">{{ data.cancelLabel ?? ('COMMON.CANCEL' | translate) }}</button>
      <button
        class="btn-primary"
        [class.!bg-accent-red]="data.destructive"
        (click)="dialogRef.close(true)"
      >
        {{ data.confirmLabel ?? ('COMMON.CONFIRM' | translate) }}
      </button>
    </mat-dialog-actions>
  `,
})
export class ConfirmDialogComponent {
  constructor(
    public dialogRef: MatDialogRef<ConfirmDialogComponent, boolean>,
    @Inject(MAT_DIALOG_DATA) public data: ConfirmDialogData
  ) {}
}
