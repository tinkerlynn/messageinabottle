import { q } from './db.js';

// A few first letters so the sea is never empty on a fresh install.
// They have no author, so they belong to no one and anyone can find them.
const LETTERS = [
  `To whoever finds this,

I walked to the end of the pier tonight because I couldn't sleep. The water was so still it held the whole moon. I don't have anything wise to tell you. I only wanted someone, somewhere, to know that tonight was beautiful and that I noticed.

I hope you notice something beautiful today too.`,
  `Hello, stranger.

Today I finally called my grandmother back after putting it off for weeks. She told me the same story about the lemon tree she always tells, and for the first time I listened properly.

If there's someone you've been meaning to call, maybe this bottle is your sign.`,
  `I'm writing this on a train with a cold cup of tea. I'm moving to a city where I don't know anyone. I'm scared and excited in equal parts, which I think might be the same feeling wearing two coats.

Wherever you are, I hope you're braver than you feel.`,
  `Dear finder,

Small things that helped me this year: opening the window first thing in the morning, saying "I don't know" out loud, drinking water before coffee, and letting the dishes wait sometimes.

Take whichever one you need.`,
  `It rained all week here, and I complained about it all week. Then this morning the sun came out and every leaf on my street was shining, and I felt silly for complaining.

Maybe the grey part is how we learn to see the shining part. Or maybe I just really needed some sun.`,
  `To you,

I don't know your name, your language or your time zone. But I know that right now you're holding something a stranger made just for whoever happened to find it.

You were the one who found it. That feels like enough of a reason to say: I'm glad you're here.`,
  `Some days are for getting things done. Some days are for getting through. Today was the second kind for me, and I made it.

If today is the second kind for you, I hope this letter is a soft place to rest for a minute.`,
  `I learned to swim when I was thirty-four. Everyone else in the class was about seven years old. They were very kind to me.

It is never too late to be a beginner at something. What would you start, if nobody was watching?`,
];

export function seedIfEmpty() {
  const { n } = q('SELECT COUNT(*) AS n FROM bottles').get();
  if (n > 0) return;
  const insert = q(
    `INSERT INTO bottles (author_user_id, author_guest, body, style, created_at, local_day, status)
     VALUES (NULL, NULL, ?, ?, ?, ?, 'sea')`,
  );
  const now = Date.now();
  LETTERS.forEach((body, i) => {
    const created = now - (i + 1) * 36e5 * 7;
    insert.run(body, Math.floor(Math.random() * 1000), created, new Date(created).toISOString().slice(0, 10));
  });
}
