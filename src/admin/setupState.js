// What the setup page cannot work out from the data itself.
const CHOICES = 'setup:choices';
const RULE_RAN = 'setup:rule-ran';

export function createSetupState({ kvs, now = () => new Date() }) {
  return {
    async read() {
      const [choices, ran] = await Promise.all([kvs.get(CHOICES), kvs.get(RULE_RAN)]);
      return { graphSkipped: false, ruleMarked: null, ...choices, ruleRanAt: ran?.at ?? null };
    },
    async choose(choice) {
      await kvs.set(CHOICES, { ...await kvs.get(CHOICES), ...choice });
    },
    // The release check calls this each time. Jira calling it is proof that the rule is in a workflow; only the first is kept.
    async ruleRan() {
      if (!(await kvs.get(RULE_RAN))) await kvs.set(RULE_RAN, { at: now().toISOString() });
    },
  };
}

// Runs the note beside the check. It can neither fail the check nor hold it up by more than the given time.
export async function alongside(check, note, limitMs = 500) {
  const noted = Promise.resolve().then(note).catch((error) => console.error('Setup note failed', { name: error?.name }));
  const result = await check();
  let timer;
  await Promise.race([noted, new Promise((resolve) => { timer = setTimeout(resolve, limitMs); })]);
  clearTimeout(timer);
  return result;
}
