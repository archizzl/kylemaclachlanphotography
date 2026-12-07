/*
 * brbti.me's quiz: nine questions, one point each, graded here so the answers never reach the
 * browser. The score gives a rank (0–5 points: 1, 6–8: 2, 9: 3), and the rank is the quiz tier of
 * the brb blog the visitor sees. Not taking it is rank 1.
 *
 * Kinds: "one" (pick one), "many" (pick all that apply; right only if exactly the right set),
 * "rank" (put in order; right only if the whole order is), "text" (typed; case and spacing ignored).
 */

export const QUESTIONS = [
  {
    kind: "one",
    text: "One of my half-sisters poured a cup of water on her head at the kitchen table when I was a child. She thought the cup was empty. It was one of those double-layered liquid cups. What was on the cup?",
    options: ["Bats and witches", "Strawberries on the vine", "Bowling balls and pins", "Ariel from the Little Mermaid", "A photo of a different cup"],
    answer: 0,
  },
  {
    kind: "one",
    text: "Where did we go camping growing up?",
    options: [
      "Kettletown",
      "Odetah",
      "Hammonasset",
      "Odetah and Hammonasset",
      "Odetah and Kettletown",
      "Kettletown and Hammonasset and Odetah",
      "Mom sold the camper so we could afford the dog",
    ],
    answer: 3,
  },
  {
    kind: "rank",
    text: "How would I rank the following Hamilton songs?",
    // In the right order; the page starts them in `start` order.
    options: ["Who Lives, Who Dies, Who Tells Your Story", "Say No to This", "The Room Where It Happens", "Your Obedient Servant", "Satisfied"],
    start: [4, 2, 0, 3, 1],
  },
  {
    kind: "many",
    text: "I respond to many names and have at least one alias. Select all of them.",
    options: ["Annie", "Bee", "B", "Ben", "Breanna", "Stephanie", "Alaina"],
    answer: [0, 1, 2, 3, 5, 6],
  },
  {
    kind: "one",
    text: "Why did we have to go back to the Torrington house? Choose the correct keyword.",
    options: ["Bathtub", "Paraphernalia", "Railing", "Shrub", "Carpet"],
    answer: 2,
  },
  { kind: "text", text: "What country did the Quest of Angel Bay take place in?", answer: ["wales"] },
  {
    kind: "text",
    text: "When I was in middle school I hacked into someone else’s MovieStarPlanet account (who scammed my sister out of rare items) by guessing the password. What was their password?",
    answer: ["kitty1"],
  },
  {
    kind: "one",
    text: "When I was a child I dropped a piece of pizza on the hardwood floor two times in rapid succession. What brand was the pizza?",
    options: ["Ellio’s", "Freschetta", "Little Caesars", "Celeste", "DiGiorno", "Tony’s"],
    answer: 0,
  },
  {
    kind: "text",
    text: "I often feel nostalgic about when I would go fishing as a child. I went back to Kettletown when I was older with my brother and father to relive the memory. How many fish did I catch?",
    answer: ["0", "zero", "none", "no fish"],
  },
];

export const rankFor = score => (score >= 9 ? 3 : score >= 6 ? 2 : 1);

const norm = s => String(s ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

// `form` is the submitted FormData. Returns { score, answers }, answers being what was sent, kept
// as given so a question can be regraded later.
export function grade(form) {
  let score = 0;
  const answers = QUESTIONS.map((q, i) => {
    const name = `q${i + 1}`;
    if (q.kind === "text") {
      const v = String(form.get(name) ?? "").slice(0, 200);
      if (q.answer.includes(norm(v))) score++;
      return v;
    }
    const picked = form.getAll(name).map(v => Number(v)).filter(n => Number.isInteger(n) && n >= 0 && n < q.options.length);
    if (q.kind === "one") {
      if (picked.length === 1 && picked[0] === q.answer) score++;
      return picked[0] ?? null;
    }
    if (q.kind === "many") {
      const set = [...new Set(picked)].sort((a, b) => a - b);
      if (set.join() === q.answer.join()) score++;
      return set;
    }
    // rank: the options' indexes in the order they were put, right when it's 0, 1, 2, …
    if (picked.length === q.options.length && picked.every((n, j) => n === j)) score++;
    return picked;
  });
  return { score, answers };
}
