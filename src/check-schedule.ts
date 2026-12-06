import type { CheckOutcome } from './analysis-worker';

export interface CheckScheduleOptions {
    /** How long a document must stay unchanged before it is checked. */
    debounceMs?: number;
    /** A warm run over this budget makes the document's Check run on save only. */
    budgetMs?: number;
}

/**
 * When each document's Check runs (#17): a debounce time after the last change, or on save only for a document
 * whose last warm run took over the budget or missed its deadline, so typing stays responsive in large files.
 */
export class CheckSchedule {
    private readonly timers = new Map<string, NodeJS.Timeout>();
    // Why a document is checked only on save
    private readonly saveOnly = new Map<string, string>();
    // The version of each document whose Check last ran, whatever its outcome
    private readonly checkedVersions = new Map<string, number>();
    private readonly debounceMs: number;
    private readonly budgetMs: number;

    constructor(options: CheckScheduleOptions = {}) {
        this.debounceMs = options.debounceMs ?? 400;
        this.budgetMs = options.budgetMs ?? 150;
    }

    /** Runs `check` once the document has not changed for the debounce time; never for a document checked on save only. */
    changed(key: string, check: () => void): void {
        clearTimeout(this.timers.get(key));
        if (this.saveOnly.has(key)) return;
        this.timers.set(key, setTimeout(() => {
            this.timers.delete(key);
            check();
        }, this.debounceMs));
    }

    /** Whether the document may be checked now; one checked on save only is not while it has unsaved changes. */
    mayCheck(key: string, { unsaved }: { unsaved: boolean }): boolean {
        return !unsaved || !this.saveOnly.has(key);
    }

    /** Why the document is checked on save only, with the longer background deadline. */
    saveOnlyReason(key: string): string | undefined {
        return this.saveOnly.get(key);
    }

    /** Records and returns the reason for checking on save only. First loads count only if they miss the deadline. */
    measured(key: string, outcome: CheckOutcome): string | undefined {
        if (outcome.status === 'paused' && outcome.deadlineExceeded) this.saveOnly.set(key, outcome.reason);
        if (outcome.status === 'done' && !outcome.firstLoad) {
            if (outcome.durationMs > this.budgetMs) this.saveOnly.set(key, `The Check took longer than the ${this.budgetMs} ms typing budget`);
            else this.saveOnly.delete(key);
        }
        return this.saveOnlyReason(key);
    }

    /** Records that the Check of this version of the document ran, with Findings, paused or over its deadline. */
    checked(key: string, version: number): void {
        this.checkedVersions.set(key, version);
    }

    /** Whether this version of the document was checked; showing it again then needs no Check, which for a large file would only overrun again. */
    isCurrent(key: string, version: number): boolean {
        return this.checkedVersions.get(key) === version;
    }

    delete(key: string): void {
        this.checkedVersions.delete(key);
        clearTimeout(this.timers.get(key));
        this.timers.delete(key);
        this.saveOnly.delete(key);
    }

    dispose(): void {
        this.timers.forEach(timer => clearTimeout(timer));
        this.timers.clear();
    }
}
