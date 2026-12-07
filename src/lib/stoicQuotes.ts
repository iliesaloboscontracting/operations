// The day sheet's "quote of the day" (Ilies, 6-7 Dec 2026: "update the quotes: Seneca, marcus aurealis, renae decartes,
// socrates, plato, alexander the great, bob proctar, epictetus, zeno of citium" - "motivation quotes from these guys" -
// "have them on random").
//
// Only lines that can be traced to a known source are kept (popular misattributions are left out on purpose). Where the
// words are a translation, the source names the work so anyone can check it. Bob Proctor's are short lines from his
// talks, so they carry no work name.
//
// "Random" but steady: each day gets a quote from a shuffled order, so the same day always gives the same quote (a
// sheet regenerated or copied later that day matches the one that went out), every quote is used once before any
// repeats, and the same quote never shows two days running.
export type Quote = { quote: string; author: string; source?: string };

export const QUOTES: Quote[] = [
  // Seneca
  { quote: "We suffer more often in imagination than in reality.", author: "Seneca", source: "Letters to Lucilius, 13" },
  { quote: "It is not because things are difficult that we do not dare; it is because we do not dare that they are difficult.", author: "Seneca", source: "Letters to Lucilius, 104" },
  { quote: "While we are postponing, life speeds by.", author: "Seneca", source: "Letters to Lucilius, 1" },
  { quote: "No man was ever wise by chance.", author: "Seneca", source: "Letters to Lucilius, 76" },
  // Marcus Aurelius
  { quote: "Waste no more time arguing about what a good man should be. Be one.", author: "Marcus Aurelius", source: "Meditations, 10.16" },
  { quote: "The impediment to action advances action. What stands in the way becomes the way.", author: "Marcus Aurelius", source: "Meditations, 5.20" },
  { quote: "If it is not right, do not do it; if it is not true, do not say it.", author: "Marcus Aurelius", source: "Meditations, 12.17" },
  { quote: "The best revenge is not to be like your enemy.", author: "Marcus Aurelius", source: "Meditations, 6.6" },
  // Epictetus
  { quote: "First say to yourself what you would be; and then do what you have to do.", author: "Epictetus", source: "Discourses, 3.23" },
  { quote: "It is difficulties that show what men are.", author: "Epictetus", source: "Discourses, 1.24" },
  { quote: "Men are disturbed not by things, but by the views they take of them.", author: "Epictetus", source: "Enchiridion, 5" },
  { quote: "No man is free who is not master of himself.", author: "Epictetus", source: "Fragments" },
  // Zeno of Citium (his words come to us through Diogenes Laertius)
  { quote: "Well-being is attained little by little, and nevertheless is no little thing itself.", author: "Zeno of Citium", source: "Diogenes Laertius, Lives, 7.26" },
  { quote: "We have two ears and one mouth, so that we may listen more and talk less.", author: "Zeno of Citium", source: "Diogenes Laertius, Lives, 7.23" },
  { quote: "Happiness is a good flow of life.", author: "Zeno of Citium", source: "Diogenes Laertius, Lives, 7.88" },
  // Socrates (his words come to us through Plato and Xenophon)
  { quote: "The unexamined life is not worth living.", author: "Socrates", source: "Plato, Apology, 38a" },
  { quote: "The shortest and surest way to live with honour is to be in reality what we would appear to be.", author: "Socrates", source: "Xenophon, Memorabilia, 2.6" },
  // Plato
  { quote: "The beginning is the most important part of the work.", author: "Plato", source: "Republic, 377a" },
  { quote: "To conquer yourself is the first and best of all victories.", author: "Plato", source: "Laws, 626e" },
  // Alexander the Great (his words come to us through Plutarch and Arrian)
  { quote: "It is a slavish thing to live in luxury, and a most kingly thing to labour.", author: "Alexander the Great", source: "Plutarch, Life of Alexander, 40" },
  { quote: "I set no limit to the labours of a man of spirit, so long as they lead to noble deeds.", author: "Alexander the Great", source: "Arrian, Anabasis, 5.26" },
  // René Descartes
  { quote: "It is not enough to have a good mind; the main thing is to use it well.", author: "René Descartes", source: "Discourse on the Method" },
  { quote: "Divide each difficulty into as many parts as possible, and as needed to solve it.", author: "René Descartes", source: "Discourse on the Method" },
  { quote: "I think, therefore I am.", author: "René Descartes", source: "Discourse on the Method" },
  // Bob Proctor
  { quote: "Faith and fear both demand you believe in something you cannot see. You choose.", author: "Bob Proctor" },
  { quote: "Set a goal so big that it excites you and scares you at the same time.", author: "Bob Proctor" },
];

// A small seeded generator (mulberry32) so the shuffle is the same on every server and every run.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(cycle: number): number[] {
  const order = QUOTES.map((_, i) => i);
  const next = rng(0x10b05 + cycle * 7919);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// The order for one cycle (QUOTES.length days), its first quote never the same as the previous cycle's last. The fix
// only ever swaps a cycle's first two, so a cycle's last quote is always its plain shuffle's last.
function cycleOrder(cycle: number): number[] {
  const order = shuffled(cycle);
  if (order.length > 1) {
    const prev = shuffled(cycle - 1);
    if (order[0] === prev[prev.length - 1]) [order[0], order[1]] = [order[1], order[0]];
  }
  return order;
}

// dateISO = the sheet's day, "YYYY-MM-DD".
export function quoteOfDay(dateISO: string): Quote {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  const day = m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000) : 0;
  const n = QUOTES.length;
  const cycle = Math.floor(day / n);
  return QUOTES[cycleOrder(cycle)[day - cycle * n]];
}

// The line under the quote: "— Author · Source", or just "— Author".
export function quoteCredit(q: Quote): string {
  return q.source ? `— ${q.author} · ${q.source}` : `— ${q.author}`;
}
