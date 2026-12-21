// Passages for data collection. Original text, everyday vocabulary, every letter well
// covered; some numbers and punctuation. Keep them free of anything personal.
export const PASSAGES = [
  'The quick brown fox jumps over the lazy dog near the edge of the quiet river.',
  'Pack my box with five dozen jugs of juice, then carry it out to the van.',
  'We should meet at the coffee shop on the corner around ten tomorrow morning.',
  'She opened the window to let in some fresh air and the sound of the rain.',
  'My brother left his keys on the kitchen table again, so I had to wait outside.',
  'The best way to learn something new is to practice a little bit every single day.',
  'After the movie ended, we walked home slowly and talked about our favorite scenes.',
  'Could you send me the notes from the meeting? I missed the last twenty minutes.',
  'The bakery down the street sells fresh bread, warm cookies, and very strong coffee.',
  'A small group of kids played soccer in the park until the lights came on.',
  'Jack quietly moved up front and seized the big ball of wax.',
  'How vexingly quick daft zebras jump over the fence at the zoo.',
  'The train was late again, so I read a few chapters of my book on the platform.',
  'Please remember to water the plants while I am away for the weekend.',
  'He fixed the old bike in the garage and rode it all the way to the beach.',
  'It was so cold this morning that the puddles on the road had turned to ice.',
  'Our team finally won the game in the last minute, and everyone went wild.',
  'I think the meeting went well, but we still need to decide on a budget.',
  'The museum is open from nine to five, and entry is free on the first Sunday.',
  'She typed the report quickly, checked it twice, and sent it before lunch.',
  'Every summer we drive up north to stay at a cabin by the lake for a week.',
  'The new phone has a bigger screen, a better camera, and a battery that lasts.',
  'Just keep going, even when it gets hard; that is how you get better at things.',
  'The waiter brought us two bowls of soup, a basket of bread, and some water.',
  'Sixty zippers were quickly picked from the woven jute bag.',
  'My grandmother taught me how to cook rice, fry eggs, and make a simple salad.',
  'The library was quiet except for the soft hum of the heater in the corner.',
  'We need to buy milk, eggs, apples, flour, and a jar of peanut butter.',
  'If you have any questions about the project, just send me a quick message.',
  'The dog barked at the mail carrier, then curled up on the porch and slept.',
  'I usually wake up at seven, make a cup of tea, and check the weather.',
  'They built a huge sandcastle with towers, walls, and a moat full of seawater.',
  'Learning to play the guitar took me months, but now I can play a few songs.',
  'The flight leaves at 6:45, so we should get to the airport by five.',
  'There are 12 months in a year, 52 weeks, and about 365 days.',
  'Room 204 is on the second floor, just past the elevators on the left.',
  'The recipe calls for 2 cups of flour, 3 eggs, and 1 cup of sugar.',
  'Call me back when you get a chance; I want to ask you about Friday.',
  'The wind picked up in the afternoon, and dark clouds rolled in over the hills.',
  'A good night of sleep makes it much easier to focus on hard problems.',
  'We painted the walls light blue and hung a few photos above the couch.',
  'The kids were excited to see the giraffes, the zebras, and the huge elephants.',
  'Quickly fix the broken jar before anyone walks in and sees the mess.',
  'Most people type faster than they think, but they rarely stop to notice it.',
  'The store will be closed on Monday, but it opens again early on Tuesday.',
  'Bring a jacket, because it gets cold by the water once the sun goes down.',
  'He wrote a long letter to his old friend and mailed it the next morning.',
  'Our neighbors invited us over for dinner, so we brought a cake for dessert.',
  'The bus stop is a five minute walk from here, right next to the pharmacy.',
  'Turn left at the second light, go past the school, and park behind the gym.',
  'Few black taxis drive up major roads on quiet hazy nights.',
  'Grumpy wizards make toxic brew for the evil queen and jack.',
  'Write down your ideas as soon as you have them, or they might slip away.',
  'The concert was loud and crowded, but the band played every song we wanted.',
  'I forgot my umbrella at work, so I got completely soaked on the way home.',
  'Fresh vegetables from the market taste so much better than the frozen kind.',
  'She solved the puzzle in under ten minutes and asked for a harder one.',
  'Can we move the call to 3:30? Something came up and I need an extra hour.',
  'The old clock in the hallway chimes every hour, even in the middle of the night.',
  'Don\'t worry about the small stuff; focus on what really matters to you.',
];

/** Common-word drills: short, high-frequency words typed in random order. */
export const COMMON_WORDS = (
  'the of and to in is you that it he was for on are as with his they at be this have from or one had by ' +
  'word but not what all were we when your can said there use an each which she do how their if will up ' +
  'other about out many then them these so some her would make like him into time has look two more write ' +
  'go see number no way could people my than first water been call who oil its now find long down day did ' +
  'get come made may part over new sound take only little work know place year live me back give most very ' +
  'after thing our just name good sentence man think say great where help through much before line right too ' +
  'mean old any same tell boy follow came want show also around form three small set put end does another ' +
  'well large must big even such because turn here why ask went men read need land different home us move ' +
  'try kind hand picture again change off play spell air away animal house point page letter mother answer ' +
  'found study still learn should world high every near add food between own below country plant last school ' +
  'father keep tree never start city earth eye light thought head under story saw left few while along might ' +
  'close something seem next hard open example begin life always those both paper together got group often run ' +
  'quick quiet quite question zero zone jump just join joy box fix next six size lazy puzzle'
).split(' ');

export function wordDrill(rng, n = 14) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(COMMON_WORDS[Math.floor(rng() * COMMON_WORDS.length)]);
  return out.join(' ');
}

export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
