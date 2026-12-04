-- Fact or Fiction: 4 new categories (Sports, Food & Drink, Music, Tech & Internet), ~156 new statements, and no repeats
-- of a statement within the same room when the host hits "Play again".
alter table public.fof_statements drop constraint if exists fof_statements_category_check;
alter table public.fof_statements add constraint fof_statements_category_check check (category in ('sci','his','ani','geo','pop','afr','spt','fod','mus','tec'));

create or replace function public.fof_set_picks(p_room uuid, p_picks text[]) returns void
language plpgsql security definer set search_path = public as $$
declare r public.fof_rooms;
begin
  select * into r from public.fof_rooms where id = p_room for update;
  if not found or not public.fof_is_member(p_room) then raise exception 'You are not in this room'; end if;
  if r.status <> 'lobby' then return; end if;
  if exists (select 1 from unnest(coalesce(p_picks, '{}')) c where c not in ('sci','his','ani','geo','pop','afr','spt','fod','mus','tec')) then
    raise exception 'Unknown category';
  end if;
  update public.fof_players
    set picks = (select coalesce(array_agg(distinct c order by c), '{}') from unnest(coalesce(p_picks, '{}')) c)
    where room_id = p_room and user_id = auth.uid();
end $$;

create or replace function public._fof_cats(p_room uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select case when cardinality(u) = 0 then array['sci','his','ani','geo','pop','afr','spt','fod','mus','tec'] else u end
  from (select coalesce(array_agg(distinct c order by c), '{}') as u
        from (select unnest(picks) c from public.fof_players where room_id = p_room and left_at is null) x) y;
$$;

alter table public.fof_rooms add column if not exists used_ids int[] not null default '{}';

create or replace function public.fof_start(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.fof_rooms; v_deck int[]; v_cats text[]; v_fresh int;
begin
  select * into r from public.fof_rooms where id = p_room for update;
  if not found or r.host_id <> auth.uid() then raise exception 'Only the host can start the game'; end if;
  if r.status <> 'lobby' then return; end if;
  if (select count(*) from public.fof_players where room_id = p_room and left_at is null) < 2 then
    raise exception 'Need at least 2 players';
  end if;
  v_cats := public._fof_cats(p_room);
  -- never repeat a statement this room has already played, unless the chosen categories have run out of fresh ones
  select count(*) into v_fresh from public.fof_statements where category = any (v_cats) and id <> all (r.used_ids);
  if v_fresh < r.total_rounds then r.used_ids := '{}'; end if;
  select coalesce(array_agg(id), '{}') into v_deck from (
    select id from public.fof_statements where category = any (v_cats) and id <> all (r.used_ids) order by random() limit r.total_rounds
  ) s;
  if cardinality(v_deck) = 0 then raise exception 'No statements in those categories'; end if;
  delete from public.fof_votes where room_id = p_room;
  update public.fof_players set score = 0, streak = 0, voted_round = 0 where room_id = p_room;
  update public.fof_rooms set status = 'playing', phase = 'question', current_round = 1, deck = v_deck, categories = v_cats,
    used_ids = r.used_ids || v_deck,
    total_rounds = cardinality(v_deck), round_started_at = now(), reveal_at = null, game_no = game_no + 1 where id = p_room;
end $$;

insert into public.fof_statements (id, category, statement, answer, why) values
  (101, 'spt', $q$Brazil is the only country to have played at every men's World Cup.$q$, true, $q$Brazil has qualified for all of them, from 1930 right up to today.$q$),
  (102, 'spt', $q$The 2022 men's World Cup was won by France.$q$, false, $q$Argentina won it, beating France on penalties in the final.$q$),
  (103, 'spt', $q$Usain Bolt's 100m world record is 9.58 seconds.$q$, true, $q$He set it in Berlin in 2009, and it still stands.$q$),
  (104, 'spt', $q$A marathon is 26.2 kilometres long.$q$, false, $q$It is 26.2 miles, which is about 42.195 kilometres.$q$),
  (105, 'spt', $q$Nigeria won Olympic gold in men's football in 1996.$q$, true, $q$The Dream Team beat Argentina 3-2 in the final in Atlanta.$q$),
  (106, 'spt', $q$Michael Jordan won eight NBA championships.$q$, false, $q$He won six, all with the Chicago Bulls.$q$),
  (107, 'spt', $q$Basketball was invented by a Canadian-born teacher in 1891.$q$, true, $q$James Naismith, born in Ontario, created it in Springfield, Massachusetts.$q$),
  (108, 'spt', $q$A golf ball has been hit on the Moon.$q$, true, $q$Astronaut Alan Shepard did it during Apollo 14 in 1971.$q$),
  (109, 'spt', $q$Nigeria's Super Eagles have won the Africa Cup of Nations three times.$q$, true, $q$They lifted the trophy in 1980, 1994 and 2013.$q$),
  (110, 'spt', $q$Cristiano Ronaldo has won the men's World Cup.$q$, false, $q$He has never won it. Portugal's best finish with him was fourth, in 2006.$q$),
  (111, 'spt', $q$Lionel Messi has won the Ballon d'Or eight times.$q$, true, $q$No other player has won it more often.$q$),
  (112, 'spt', $q$The Summer Olympic Games are held every two years.$q$, false, $q$They are held every four years.$q$),
  (113, 'spt', $q$The 2010 World Cup was the first one held in Africa.$q$, true, $q$South Africa hosted it.$q$),
  (114, 'spt', $q$Serena Williams won 23 Grand Slam singles titles.$q$, true, $q$That is the most of any player in the Open Era.$q$),
  (115, 'spt', $q$The Ashes is a cricket series between England and India.$q$, false, $q$It is played between England and Australia.$q$),
  (116, 'spt', $q$Muhammad Ali was born with the name Cassius Clay.$q$, true, $q$He changed it after joining the Nation of Islam in the 1960s.$q$),
  (117, 'spt', $q$Eliud Kipchoge ran a marathon in under two hours in 2019.$q$, true, $q$He did it in 1:59:40, but it was not an official record because of the pacing set-up.$q$),
  (118, 'spt', $q$Pelé won three World Cups.$q$, true, $q$He won in 1958, 1962 and 1970, a record for a men's player.$q$),
  (119, 'spt', $q$Nigeria has won the men's FIFA World Cup.$q$, false, $q$Nigeria has never won it. Their best result was reaching the round of 16.$q$),
  (120, 'spt', $q$The Olympic flag has five interlocking rings.$q$, true, $q$They stand for the five inhabited continents joined together.$q$),
  (121, 'spt', $q$Chess is an Olympic sport.$q$, false, $q$It is not part of the Olympic Games, though the separate Chess Olympiad exists.$q$),
  (122, 'spt', $q$In tennis, 'love' means zero.$q$, true, $q$The word is thought to come from the French 'l'oeuf', meaning egg, shaped like a zero.$q$),
  (123, 'spt', $q$The Olympic Games began in ancient Rome.$q$, false, $q$They began in ancient Greece, at Olympia, over 2,700 years ago.$q$),
  (124, 'spt', $q$A football match can be decided by a penalty shootout.$q$, true, $q$Shootouts were introduced to settle knockout games without a replay.$q$),
  (131, 'fod', $q$Botanically, a tomato is a fruit.$q$, true, $q$It grows from a flower and holds seeds, which is what makes it a fruit.$q$),
  (132, 'fod', $q$Peanuts are true nuts.$q$, false, $q$They are legumes, in the same family as beans and lentils.$q$),
  (133, 'fod', $q$Jollof rice is named after the Wolof people.$q$, true, $q$The dish is believed to have started in the Senegambia region.$q$),
  (134, 'fod', $q$Chocolate is made from the cassava plant.$q$, false, $q$It is made from the seeds of the cacao tree.$q$),
  (135, 'fod', $q$Cashew nuts grow on the outside of a fruit.$q$, true, $q$The nut hangs below the cashew apple.$q$),
  (136, 'fod', $q$The heat of chillies is measured in Beaufort units.$q$, false, $q$It is measured in Scoville units.$q$),
  (137, 'fod', $q$A pineapple plant takes well over a year to produce one fruit.$q$, true, $q$Each plant gives only one pineapple at a time, after roughly 18 to 24 months.$q$),
  (138, 'fod', $q$The word 'sushi' means raw fish.$q$, false, $q$It refers to the vinegared rice. Raw fish on its own is sashimi.$q$),
  (139, 'fod', $q$Coffee beans are the seeds of a fruit.$q$, true, $q$They sit inside the red 'coffee cherry'.$q$),
  (140, 'fod', $q$Carrots were originally purple or yellow.$q$, true, $q$Orange carrots were bred later, famously in the Netherlands.$q$),
  (141, 'fod', $q$Black pepper and chilli pepper come from the same plant.$q$, false, $q$They are unrelated. Black pepper is a vine, chilli is a Capsicum.$q$),
  (142, 'fod', $q$Nigeria is the world's largest producer of yams.$q$, true, $q$It grows well over half of the world's supply.$q$),
  (143, 'fod', $q$Bananas grow on trees.$q$, false, $q$The banana plant is a giant herb. What looks like a trunk is tightly packed leaves.$q$),
  (144, 'fod', $q$Ghana and Côte d'Ivoire together grow more than half of the world's cocoa.$q$, true, $q$West Africa is the heart of global chocolate.$q$),
  (145, 'fod', $q$Botanically, a banana is a berry but a strawberry is not.$q$, true, $q$True berries form from a single flower ovary, and strawberries do not.$q$),
  (146, 'fod', $q$Swallowed chewing gum stays in your stomach for seven years.$q$, false, $q$It passes through your system like other food that you can't digest.$q$),
  (147, 'fod', $q$Saffron is the most expensive spice by weight.$q$, true, $q$Each flower yields only three tiny threads, picked by hand.$q$),
  (148, 'fod', $q$Pizza was invented in France.$q$, false, $q$It comes from Naples, Italy.$q$),
  (149, 'fod', $q$Ketchup was once sold as medicine.$q$, true, $q$In the 1830s a doctor marketed tomato ketchup pills.$q$),
  (150, 'fod', $q$Eating carrots gives you night vision.$q$, false, $q$It was a World War II myth used to hide the use of radar.$q$),
  (151, 'fod', $q$Fortune cookies were popularised in the United States, not China.$q$, true, $q$They are an American-Japanese-Chinese invention, rarely found in China.$q$),
  (152, 'fod', $q$White chocolate contains no cocoa solids.$q$, true, $q$It is made from cocoa butter, sugar and milk.$q$),
  (153, 'fod', $q$Sugarcane is the world's most produced crop by weight.$q$, true, $q$It outweighs maize, rice and wheat.$q$),
  (154, 'fod', $q$After water, tea is the most consumed drink in the world.$q$, true, $q$Billions of cups are drunk every day.$q$),
  (161, 'mus', $q$Burna Boy has won a Grammy Award.$q$, true, $q$He won Best Global Music Album in 2021 for 'Twice as Tall'.$q$),
  (162, 'mus', $q$Beethoven wrote some of his greatest music after going deaf.$q$, true, $q$His Ninth Symphony was finished when he could barely hear.$q$),
  (163, 'mus', $q$The Beatles came from London.$q$, false, $q$They formed in Liverpool.$q$),
  (164, 'mus', $q$Afrobeat and Afrobeats are different genres.$q$, true, $q$Afrobeat is Fela Kuti's 1970s sound. Afrobeats is today's pop-driven wave.$q$),
  (165, 'mus', $q$A standard piano has 100 keys.$q$, false, $q$It has 88 keys, 52 white and 36 black.$q$),
  (166, 'mus', $q$Rihanna is from Jamaica.$q$, false, $q$She is from Barbados.$q$),
  (167, 'mus', $q$Wizkid's 'Essence' with Tems reached the US Billboard Hot 100.$q$, true, $q$It peaked in the top 10.$q$),
  (168, 'mus', $q$Taylor Swift released her first album in 2016.$q$, false, $q$Her debut came out in 2006.$q$),
  (169, 'mus', $q$Davido's full name is David Adedeji Adeleke.$q$, true, $q$He was born in Atlanta and raised in Lagos.$q$),
  (170, 'mus', $q$The saxophone is a brass instrument.$q$, false, $q$It is a woodwind, because sound is made with a reed.$q$),
  (171, 'mus', $q$Mozart started composing when he was about five years old.$q$, true, $q$He was a child prodigy who toured Europe as a kid.$q$),
  (172, 'mus', $q$Bob Marley was born in the United States.$q$, false, $q$He was born in Jamaica.$q$),
  (173, 'mus', $q$Hip-hop began in Los Angeles.$q$, false, $q$It began in the Bronx, New York, in the 1970s.$q$),
  (174, 'mus', $q$Beyoncé was a member of Destiny's Child.$q$, true, $q$The group had hits like 'Survivor' and 'Say My Name'.$q$),
  (175, 'mus', $q$Highlife music has roots in Ghana.$q$, true, $q$It then spread across West Africa, especially Nigeria.$q$),
  (176, 'mus', $q$Elvis Presley was British.$q$, false, $q$He was born in Mississippi, USA.$q$),
  (177, 'mus', $q$'Gangnam Style' was the first YouTube video to reach one billion views.$q$, true, $q$It got there in December 2012.$q$),
  (178, 'mus', $q$Freddie Mercury was born in Zanzibar.$q$, true, $q$The Queen frontman was born in what is now Tanzania.$q$),
  (179, 'mus', $q$Spotify was founded in Norway.$q$, false, $q$It was founded in Sweden, in 2006.$q$),
  (180, 'mus', $q$'A cappella' means singing without instruments.$q$, true, $q$The term comes from Italian for 'in the manner of the chapel'.$q$),
  (181, 'mus', $q$Justin Bieber was discovered on TikTok.$q$, false, $q$He was discovered on YouTube, years before TikTok existed.$q$),
  (182, 'mus', $q$Reggae music comes from Jamaica.$q$, true, $q$It grew out of ska and rocksteady in the late 1960s.$q$),
  (183, 'mus', $q$Fela Kuti was from Ghana.$q$, false, $q$He was born in Abeokuta, Nigeria.$q$),
  (184, 'mus', $q$A standard violin has four strings.$q$, true, $q$They are tuned G, D, A and E.$q$),
  (191, 'tec', $q$Wi-Fi officially stands for 'Wireless Fidelity'.$q$, false, $q$It stands for nothing. The name was invented by a branding agency.$q$),
  (192, 'tec', $q$The first website went online in 1991.$q$, true, $q$Tim Berners-Lee built it at CERN.$q$),
  (193, 'tec', $q$Google was founded in 2005.$q$, false, $q$It was founded in 1998.$q$),
  (194, 'tec', $q$The first computer 'bug' was a real moth.$q$, true, $q$It was found stuck in a computer relay in 1947.$q$),
  (195, 'tec', $q$Bluetooth is named after a Swedish king.$q$, false, $q$It is named after Harald Bluetooth, a Danish king.$q$),
  (196, 'tec', $q$Tim Berners-Lee sent the first email using the @ symbol.$q$, false, $q$Ray Tomlinson did it in 1971.$q$),
  (197, 'tec', $q$More than half of the world's population uses social media.$q$, true, $q$Over five billion people are on it today.$q$),
  (198, 'tec', $q$The first iPhone launched without an App Store.$q$, true, $q$The App Store arrived a year later, in 2008.$q$),
  (199, 'tec', $q$A byte is made of eight bits.$q$, true, $q$A bit is a single 1 or 0.$q$),
  (200, 'tec', $q$Bitcoin was created by Elon Musk.$q$, false, $q$It was created under the name Satoshi Nakamoto, whose identity is still unknown.$q$),
  (201, 'tec', $q$The first text message ever sent said 'Hello'.$q$, false, $q$It said 'Merry Christmas', in 1992.$q$),
  (202, 'tec', $q$Amazon began as an online bookstore.$q$, true, $q$It started selling books in 1995 from a garage.$q$),
  (203, 'tec', $q$Facebook launched in 2010.$q$, false, $q$It launched in 2004, at Harvard.$q$),
  (204, 'tec', $q$The first YouTube video was uploaded in 2005.$q$, true, $q$It was called 'Me at the zoo' and was 19 seconds long.$q$),
  (205, 'tec', $q$The term 'artificial intelligence' was invented in the 2010s.$q$, false, $q$It was coined in 1956 at a conference at Dartmouth.$q$),
  (206, 'tec', $q$Python is named after the snake.$q$, false, $q$It is named after the comedy group Monty Python.$q$),
  (207, 'tec', $q$The computer mouse was invented in the 1960s.$q$, true, $q$Douglas Engelbart showed the first one in 1964.$q$),
  (208, 'tec', $q$WhatsApp was founded by Mark Zuckerberg.$q$, false, $q$It was created by Jan Koum and Brian Acton. Facebook bought it in 2014.$q$),
  (209, 'tec', $q$TikTok is owned by a Chinese company.$q$, true, $q$ByteDance created it.$q$),
  (210, 'tec', $q$ChatGPT was released to the public in November 2022.$q$, true, $q$It reached a million users in five days.$q$),
  (211, 'tec', $q$The internet and the World Wide Web are the same thing.$q$, false, $q$The web is just one service that runs on the internet.$q$),
  (212, 'tec', $q$The word 'robot' comes from a Czech word.$q$, true, $q$It comes from 'robota', meaning forced labour, in a 1920 play.$q$),
  (213, 'tec', $q$The first Apple computer was sold in 1976.$q$, true, $q$The Apple I was hand-built by Steve Wozniak.$q$),
  (214, 'tec', $q$Android phones are made by Apple.$q$, false, $q$Android is made by Google.$q$),
  (301, 'sci', $q$Octopuses have three hearts.$q$, true, $q$Two pump blood to the gills and one to the rest of the body.$q$),
  (302, 'sci', $q$Goldfish have a three-second memory.$q$, false, $q$They can remember things for months.$q$),
  (303, 'sci', $q$Diamonds are made of carbon.$q$, true, $q$So is graphite, but the atoms are arranged differently.$q$),
  (304, 'sci', $q$Lightning is hotter than the surface of the Sun.$q$, true, $q$A bolt reaches about 30,000 K, compared with about 5,500 K on the Sun's surface.$q$),
  (305, 'sci', $q$Blood inside your body is blue.$q$, false, $q$It is always red. Veins just look blue through skin.$q$),
  (306, 'sci', $q$Sunlight takes about eight minutes to reach Earth.$q$, true, $q$Light covers roughly 150 million km in that time.$q$),
  (307, 'sci', $q$Saturn is less dense than water.$q$, true, $q$In a big enough bathtub, it would float.$q$),
  (308, 'sci', $q$We lose most of our body heat through our heads.$q$, false, $q$Heat is lost through any uncovered skin about equally.$q$),
  (309, 'sci', $q$Venus is hotter than Mercury.$q$, true, $q$Its thick atmosphere traps heat, even though Mercury is closer to the Sun.$q$),
  (310, 'sci', $q$The Moon makes its own light.$q$, false, $q$It only reflects sunlight.$q$),
  (311, 'his', $q$The Eiffel Tower was built for a World's Fair.$q$, true, $q$It opened for the 1889 Exposition Universelle in Paris.$q$),
  (312, 'his', $q$The Titanic sank in 1920.$q$, false, $q$It sank in April 1912.$q$),
  (313, 'his', $q$Mansa Musa of Mali is often called one of the richest people in history.$q$, true, $q$His 1324 pilgrimage to Mecca reportedly shook gold prices across the region.$q$),
  (314, 'his', $q$The Berlin Wall fell in 1979.$q$, false, $q$It fell in 1989.$q$),
  (315, 'his', $q$The Benin Bronzes come from what is now Nigeria.$q$, true, $q$They were made by artists of the Kingdom of Benin.$q$),
  (316, 'his', $q$Abraham Lincoln was the first US president.$q$, false, $q$George Washington was the first.$q$),
  (317, 'his', $q$Nigeria gained independence from Britain in 1960.$q$, true, $q$Independence Day is 1 October.$q$),
  (318, 'his', $q$Christopher Columbus was Portuguese.$q$, false, $q$He is believed to have been born in Genoa, in present-day Italy.$q$),
  (319, 'his', $q$Oxford University is older than the Aztec Empire.$q$, true, $q$Teaching at Oxford began around 1096. The Aztec capital was founded in 1325.$q$),
  (320, 'his', $q$Queen Amina of Zazzau was a Hausa warrior queen.$q$, true, $q$She is remembered for expanding her kingdom in what is now northern Nigeria.$q$),
  (321, 'ani', $q$A group of flamingos is called a flamboyance.$q$, true, $q$It fits their bright pink colour.$q$),
  (322, 'ani', $q$Bats are blind.$q$, false, $q$They can see, and many also use echolocation.$q$),
  (323, 'ani', $q$Crows can recognise individual human faces.$q$, true, $q$They can even remember who treated them badly.$q$),
  (324, 'ani', $q$Camels store water in their humps.$q$, false, $q$The humps store fat.$q$),
  (325, 'ani', $q$The blue whale is the largest animal known to have ever lived.$q$, true, $q$It can reach about 30 metres long.$q$),
  (326, 'ani', $q$Sharks are mammals.$q$, false, $q$They are fish.$q$),
  (327, 'ani', $q$Dolphins sleep with half of their brain awake.$q$, true, $q$This lets them keep surfacing to breathe.$q$),
  (328, 'ani', $q$Ostriches bury their heads in the sand when scared.$q$, false, $q$It's a myth. They lie low and press their necks to the ground.$q$),
  (329, 'ani', $q$There are penguins that live in Africa.$q$, true, $q$African penguins live on the coasts of South Africa and Namibia.$q$),
  (330, 'ani', $q$Giraffes have more neck bones than humans.$q$, false, $q$Both have seven. Giraffe bones are just much longer.$q$),
  (331, 'geo', $q$Russia spans eleven time zones.$q$, true, $q$It is the most of any country.$q$),
  (332, 'geo', $q$The Sahara is the largest desert in the world.$q$, false, $q$Antarctica is bigger. The Sahara is the largest hot desert.$q$),
  (333, 'geo', $q$Vatican City is the smallest country in the world.$q$, true, $q$It covers about 0.44 square kilometres.$q$),
  (334, 'geo', $q$Sydney is the capital of Australia.$q$, false, $q$The capital is Canberra.$q$),
  (335, 'geo', $q$Africa has 54 recognised countries.$q$, true, $q$It is the continent with the most countries.$q$),
  (336, 'geo', $q$Mount Everest is on the border of India and China.$q$, false, $q$It is on the border of Nepal and China.$q$),
  (337, 'geo', $q$Indonesia has more than 17,000 islands.$q$, true, $q$About 6,000 of them are inhabited.$q$),
  (338, 'geo', $q$The Pacific is the smallest ocean.$q$, false, $q$It is the largest. The Arctic is the smallest.$q$),
  (339, 'geo', $q$Lake Chad borders Nigeria.$q$, true, $q$It is shared by Nigeria, Niger, Chad and Cameroon.$q$),
  (340, 'geo', $q$Switzerland has a coastline.$q$, false, $q$It is landlocked, surrounded by other countries.$q$),
  (341, 'pop', $q$Nollywood is the second-largest film industry in the world by number of films.$q$, true, $q$Only India's Bollywood makes more.$q$),
  (342, 'pop', $q$Harry Potter was written by Suzanne Collins.$q$, false, $q$It was written by J.K. Rowling.$q$),
  (343, 'pop', $q$Mickey Mouse first appeared in 1928.$q$, true, $q$He debuted in the short 'Steamboat Willie'.$q$),
  (344, 'pop', $q$The Simpsons is the longest-running American animated TV series.$q$, true, $q$It first aired in 1989.$q$),
  (345, 'pop', $q$Game of Thrones is based on books by J.R.R. Tolkien.$q$, false, $q$It is based on George R.R. Martin's 'A Song of Ice and Fire'.$q$),
  (346, 'pop', $q$Squid Game is a South Korean series.$q$, true, $q$It became Netflix's most-watched show at the time of its release.$q$),
  (347, 'pop', $q$Michael Jackson began his career in the Jackson 5.$q$, true, $q$He joined the family group as a child.$q$),
  (348, 'pop', $q$The film Titanic won 11 Oscars.$q$, true, $q$It tied the record held by Ben-Hur.$q$),
  (349, 'pop', $q$The 2023 film Barbie was directed by Christopher Nolan.$q$, false, $q$It was directed by Greta Gerwig.$q$),
  (350, 'pop', $q$Mario's original name in the first game was 'Jumpman'.$q$, true, $q$He was later named after a landlord, Mario Segale.$q$),
  (351, 'afr', $q$Africa is the second-largest continent by area.$q$, true, $q$Only Asia is larger.$q$),
  (352, 'afr', $q$The Nile flows north into the Mediterranean Sea.$q$, true, $q$It is one of the few major rivers that flow northward.$q$),
  (353, 'afr', $q$Mombasa is the capital of Kenya.$q$, false, $q$The capital is Nairobi.$q$),
  (354, 'afr', $q$Nelson Mandela spent 27 years in prison.$q$, true, $q$He was released in 1990 and became president in 1994.$q$),
  (355, 'afr', $q$Kumasi is the capital of Ghana.$q$, false, $q$The capital is Accra.$q$),
  (356, 'afr', $q$Nigeria has more than 250 ethnic groups.$q$, true, $q$The largest are the Hausa-Fulani, Yoruba and Igbo.$q$),
  (357, 'afr', $q$Victoria Falls sits on the border of Zambia and Zimbabwe.$q$, true, $q$Locals call it 'Mosi-oa-Tunya', the smoke that thunders.$q$),
  (358, 'afr', $q$Cairo is the capital of Morocco.$q$, false, $q$Cairo is the capital of Egypt. Morocco's capital is Rabat.$q$),
  (359, 'afr', $q$Lagos is one of the largest cities in Africa by population.$q$, true, $q$Millions of people live in its metro area.$q$),
  (360, 'afr', $q$The currency of Nigeria is the cedi.$q$, false, $q$Nigeria uses the naira. The cedi is Ghana's currency.$q$)
on conflict (id) do update set category=excluded.category, statement=excluded.statement, answer=excluded.answer, why=excluded.why;
