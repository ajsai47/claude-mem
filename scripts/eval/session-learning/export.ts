import { scenarios, questions, history } from './scenarios';
console.log(
  JSON.stringify(
    scenarios.map((s) => ({
      project: s.project,
      records: history(s).map((e) => e.command + ' -> ' + e.stdout),
      queries: questions(s).map((q) => q.query),
    })),
  ),
);
