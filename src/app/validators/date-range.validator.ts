import { AbstractControl, ValidationErrors, ValidatorFn } from "@angular/forms";

export const dateRangeValidator: ValidatorFn = (group: AbstractControl): ValidationErrors | null => {
  const after = group.get("afterAt")?.value;
  const before = group.get("beforeAt")?.value;
  return after && before && after > before ? { dateRange: true } : null;
};
