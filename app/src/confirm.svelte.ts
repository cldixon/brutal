/** Asks before something that can't be undone; Confirm.svelte (once, in App) shows the question. */
export interface Question {
  title: string;
  text: string;
  /** The button that goes ahead, named for what it does. */
  action: string;
}

export const asking = $state<{ question: Question | null }>({ question: null });
let settle: ((yes: boolean) => void) | null = null;

export function confirm(question: Question): Promise<boolean> {
  settle?.(false);
  asking.question = question;
  return new Promise((resolve) => {
    settle = resolve;
  });
}

export function answer(yes: boolean) {
  settle?.(yes);
  settle = null;
  asking.question = null;
}
