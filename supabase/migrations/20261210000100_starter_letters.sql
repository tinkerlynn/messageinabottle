-- A few first letters so the sea is never empty on a fresh project.
-- They have no author, so they belong to no one and anyone can find them.

insert into public.bottles (body, style, created_at, local_day)
select body, floor(random() * 1000)::int, now() - (n || ' hours')::interval, (now() - (n || ' hours')::interval)::date
from (values
  (7,  E'To whoever finds this,\n\nI walked to the end of the pier tonight because I couldn''t sleep. The water was so still it held the whole moon. I don''t have anything wise to tell you. I only wanted someone, somewhere, to know that tonight was beautiful and that I noticed.\n\nI hope you notice something beautiful today too.'),
  (14, E'Hello, stranger.\n\nToday I finally called my grandmother back after putting it off for weeks. She told me the same story about the lemon tree she always tells, and for the first time I listened properly.\n\nIf there''s someone you''ve been meaning to call, maybe this bottle is your sign.'),
  (21, E'I''m writing this on a train with a cold cup of tea. I''m moving to a city where I don''t know anyone. I''m scared and excited in equal parts, which I think might be the same feeling wearing two coats.\n\nWherever you are, I hope you''re braver than you feel.'),
  (28, E'Dear finder,\n\nSmall things that helped me this year: opening the window first thing in the morning, saying "I don''t know" out loud, drinking water before coffee, and letting the dishes wait sometimes.\n\nTake whichever one you need.'),
  (35, E'It rained all week here, and I complained about it all week. Then this morning the sun came out and every leaf on my street was shining, and I felt silly for complaining.\n\nMaybe the grey part is how we learn to see the shining part. Or maybe I just really needed some sun.'),
  (42, E'To you,\n\nI don''t know your name, your language or your time zone. But I know that right now you''re holding something a stranger made just for whoever happened to find it.\n\nYou were the one who found it. That feels like enough of a reason to say: I''m glad you''re here.'),
  (49, E'Some days are for getting things done. Some days are for getting through. Today was the second kind for me, and I made it.\n\nIf today is the second kind for you, I hope this letter is a soft place to rest for a minute.'),
  (56, E'I learned to swim when I was thirty-four. Everyone else in the class was about seven years old. They were very kind to me.\n\nIt is never too late to be a beginner at something. What would you start, if nobody was watching?')
) as letters (n, body)
where not exists (select 1 from public.bottles);
