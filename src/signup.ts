/** The sign-up pages, in order: one question per page. The first run adds a welcome and a "ready" page around the three questions;
 *  "Add a child" on the grown-ups page is just the questions. Pure, so it is unit tested. */
export type SignupStep = 'welcome' | 'name' | 'start' | 'help' | 'ready';
export const signupSteps = (first: boolean): SignupStep[] => (first ? ['welcome', 'name', 'start', 'help', 'ready'] : ['name', 'start', 'help']);
/** May the grown-up move on from this page? Every page after the welcome needs a name, and a full house cannot add another child. */
export const signupCanGo = (step: SignupStep, name: string, full: boolean): boolean => !full && (step === 'welcome' || name.trim().length > 0);
