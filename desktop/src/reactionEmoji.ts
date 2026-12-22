export type EmojiEntry = { emoji: string; name: string };
export type EmojiGroup = { id: string; label: string; emojis: EmojiEntry[] };

export const DEFAULT_REACTIONS = ["👍", "👎", "❤️", "😂", "🎉"] as const;
export const QUICK_REACTION_COUNT = DEFAULT_REACTIONS.length;
const PIN_CAP = 12;

const RAW_GROUPS: { id: string; label: string; rows: string }[] = [
  {
    id: "smileys",
    label: "Smileys & emotion",
    rows: `
😀 grinning face
😃 grinning face with big eyes
😄 grinning face with smiling eyes
😁 beaming face with smiling eyes
😆 grinning squinting face
😅 grinning face with sweat
🤣 rolling on the floor laughing
😂 face with tears of joy
🙂 slightly smiling face
🙃 upside-down face
😉 winking face
😊 smiling face with smiling eyes
😇 smiling face with halo
🥰 smiling face with hearts
😍 smiling face with heart-eyes
🤩 star-struck
😘 face blowing a kiss
😗 kissing face
☺️ smiling face
😚 kissing face with closed eyes
😙 kissing face with smiling eyes
🥲 smiling face with tear
😋 face savoring food
😛 face with tongue
😜 winking face with tongue
🤪 zany face
😝 squinting face with tongue
🤑 money-mouth face
🤗 smiling face with open hands
🤭 face with hand over mouth
🫢 face with open eyes and hand over mouth
🫣 face with peeking eye
🤫 shushing face
🤔 thinking face
🫡 saluting face
🤐 zipper-mouth face
🤨 face with raised eyebrow
😐 neutral face
😑 expressionless face
😶 face without mouth
🫥 dotted line face
😏 smirking face
😒 unamused face
🙄 face with rolling eyes
😬 grimacing face
🤥 lying face
😌 relieved face
😔 pensive face
😪 sleepy face
🤤 drooling face
😴 sleeping face
😷 face with medical mask
🤒 face with thermometer
🤕 face with head-bandage
🤢 nauseated face
🤮 face vomiting
🥵 hot face
🥶 cold face
🥴 woozy face
😵 face with crossed-out eyes
🤯 exploding head
🤠 cowboy hat face
🥳 partying face
🥸 disguised face
😎 smiling face with sunglasses
🤓 nerd face
🧐 face with monocle
😕 confused face
🫤 face with diagonal mouth
😟 worried face
🙁 slightly frowning face
☹️ frowning face
😮 face with open mouth
😯 hushed face
😲 astonished face
😳 flushed face
🥺 pleading face
🥹 face holding back tears
😦 frowning face with open mouth
😧 anguished face
😨 fearful face
😰 anxious face with sweat
😥 sad but relieved face
😢 crying face
😭 loudly crying face
😱 face screaming in fear
😖 confounded face
😣 persevering face
😞 disappointed face
😓 downcast face with sweat
😩 weary face
😫 tired face
🥱 yawning face
😤 face with steam from nose
😡 enraged face
😠 angry face
🤬 face with symbols on mouth
😈 smiling face with horns
👿 angry face with horns
💀 skull
☠️ skull and crossbones
💩 pile of poo
🤡 clown face
👹 ogre
👺 goblin
👻 ghost
👽 alien
👾 alien monster
🤖 robot
❤️ red heart
🧡 orange heart
💛 yellow heart
💚 green heart
💙 blue heart
💜 purple heart
🖤 black heart
🤍 white heart
🤎 brown heart
💔 broken heart
❣️ heart exclamation
💕 two hearts
💞 revolving hearts
💓 beating heart
💗 growing heart
💖 sparkling heart
💘 heart with arrow
💝 heart with ribbon
❤️‍🔥 heart on fire
💯 hundred points
`,
  },
  {
    id: "people",
    label: "People & body",
    rows: `
👋 waving hand
🤚 raised back of hand
🖐️ hand with fingers splayed
✋ raised hand
🖖 vulcan salute
👌 ok hand
🤌 pinched fingers
🤏 pinching hand
✌️ victory hand
🤞 crossed fingers
🫰 hand with index finger and thumb crossed
🤟 love-you gesture
🤘 sign of the horns
🤙 call me hand
👈 backhand index pointing left
👉 backhand index pointing right
👆 backhand index pointing up
🖕 middle finger
👇 backhand index pointing down
☝️ index pointing up
👍 thumbs up
👎 thumbs down
✊ raised fist
👊 oncoming fist
🤛 left-facing fist
🤜 right-facing fist
👏 clapping hands
🙌 raising hands
🫶 heart hands
👐 open hands
🤲 palms up together
🤝 handshake
🙏 folded hands
✍️ writing hand
💅 nail polish
🤳 selfie
💪 flexed biceps
🦾 mechanical arm
🦿 mechanical leg
🦵 leg
🦶 foot
👂 ear
🦻 ear with hearing aid
👃 nose
🧠 brain
👀 eyes
👁️ eye
👅 tongue
👄 mouth
👶 baby
🧒 child
👦 boy
👧 girl
🧑 person
👨 man
👩 woman
🧔 person beard
👴 old man
👵 old woman
🙅 person gesturing no
🙆 person gesturing ok
💁 person tipping hand
🙋 person raising hand
🧏 deaf person
🙇 person bowing
🤦 person facepalming
🤷 person shrugging
`,
  },
  {
    id: "animals",
    label: "Animals & nature",
    rows: `
🐶 dog face
🐱 cat face
🐭 mouse face
🐹 hamster
🐰 rabbit face
🦊 fox
🐻 bear
🐼 panda
🐨 koala
🐯 tiger face
🦁 lion
🐮 cow face
🐷 pig face
🐸 frog
🐵 monkey face
🙈 see-no-evil monkey
🙉 hear-no-evil monkey
🙊 speak-no-evil monkey
🐒 monkey
🐔 chicken
🐧 penguin
🐦 bird
🐤 baby chick
🦆 duck
🦅 eagle
🦉 owl
🦇 bat
🐺 wolf
🐗 boar
🐴 horse face
🦄 unicorn
🐝 honeybee
🐛 bug
🦋 butterfly
🐌 snail
🐞 lady beetle
🐜 ant
🪲 beetle
🐢 turtle
🐍 snake
🦎 lizard
🦖 t-rex
🦕 sauropod
🐙 octopus
🦑 squid
🦐 shrimp
🦞 lobster
🦀 crab
🐡 blowfish
🐠 tropical fish
🐟 fish
🐬 dolphin
🐳 spouting whale
🐋 whale
🦈 shark
🐊 crocodile
🐅 tiger
🐆 leopard
🦓 zebra
🦍 gorilla
🐘 elephant
🦛 hippopotamus
🦏 rhinoceros
🐪 camel
🦒 giraffe
🦘 kangaroo
🐄 cow
🐎 horse
🐖 pig
🐑 ewe
🐐 goat
🦌 deer
🐕 dog
🐈 cat
🐓 rooster
🦃 turkey
🦚 peacock
🦜 parrot
🦢 swan
🕊️ dove
🐇 rabbit
🦝 raccoon
🦨 skunk
🦡 badger
🦦 otter
🦥 sloth
🐿️ chipmunk
🦔 hedgehog
🐾 paw prints
🌵 cactus
🎄 christmas tree
🌲 evergreen tree
🌳 deciduous tree
🌴 palm tree
🌱 seedling
🌿 herb
☘️ shamrock
🍀 four leaf clover
🍁 maple leaf
🍂 fallen leaf
🍃 leaf fluttering in wind
🌸 cherry blossom
🌹 rose
🌺 hibiscus
🌻 sunflower
🌼 blossom
🌷 tulip
`,
  },
  {
    id: "food",
    label: "Food & drink",
    rows: `
🍏 green apple
🍎 red apple
🍐 pear
🍊 tangerine
🍋 lemon
🍌 banana
🍉 watermelon
🍇 grapes
🍓 strawberry
🫐 blueberries
🍈 melon
🍒 cherries
🍑 peach
🥭 mango
🍍 pineapple
🥥 coconut
🥝 kiwi fruit
🍅 tomato
🍆 eggplant
🥑 avocado
🥦 broccoli
🥒 cucumber
🌶️ hot pepper
🌽 ear of corn
🥕 carrot
🧄 garlic
🧅 onion
🥔 potato
🥐 croissant
🥯 bagel
🍞 bread
🥖 baguette
🥨 pretzel
🧀 cheese wedge
🥚 egg
🍳 cooking
🥞 pancakes
🧇 waffle
🥓 bacon
🥩 cut of meat
🍗 poultry leg
🌭 hot dog
🍔 hamburger
🍟 french fries
🍕 pizza
🥪 sandwich
🌮 taco
🌯 burrito
🥗 green salad
🍝 spaghetti
🍜 steaming bowl
🍣 sushi
🍱 bento box
🥟 dumpling
🍦 soft ice cream
🍧 shaved ice
🍨 ice cream
🍩 doughnut
🍪 cookie
🎂 birthday cake
🍰 shortcake
🧁 cupcake
🥧 pie
🍫 chocolate bar
🍬 candy
🍭 lollipop
🍮 custard
🍯 honey pot
🥛 glass of milk
☕ hot beverage
🍵 teacup
🧃 beverage box
🥤 cup with straw
🧋 bubble tea
🍺 beer mug
🍻 clinking beer mugs
🥂 clinking glasses
🍷 wine glass
🥃 tumbler glass
🍸 cocktail glass
🍹 tropical drink
🍾 bottle with popping cork
`,
  },
  {
    id: "travel",
    label: "Travel & places",
    rows: `
🚗 automobile
🚕 taxi
🚙 sport utility vehicle
🚌 bus
🚎 trolleybus
🏎️ racing car
🚓 police car
🚑 ambulance
🚒 fire engine
🚐 minibus
🚚 delivery truck
🚛 articulated lorry
🚜 tractor
🏍️ motorcycle
🛵 motor scooter
🚲 bicycle
🛴 kick scooter
🛹 skateboard
⛽ fuel pump
🚨 police car light
⚓ anchor
⛵ sailboat
🚤 speedboat
🛳️ passenger ship
⛴️ ferry
🚢 ship
✈️ airplane
🛫 airplane departure
🛬 airplane arrival
🪂 parachute
💺 seat
🚁 helicopter
🚀 rocket
🛸 flying saucer
🏠 house
🏡 house with garden
🏢 office building
🏥 hospital
🏦 bank
🏨 hotel
🏪 convenience store
🏫 school
🏬 department store
🏭 factory
🏰 castle
🗼 tokyo tower
🗽 statue of liberty
⛪ church
🕌 mosque
🕍 synagogue
⛩️ shinto shrine
⛲ fountain
⛺ tent
🌃 night with stars
🏙️ cityscape
🌄 sunrise over mountains
🌅 sunrise
🌆 cityscape at dusk
🌇 sunset
🌉 bridge at night
🎡 ferris wheel
🎢 roller coaster
🎠 carousel horse
`,
  },
  {
    id: "activities",
    label: "Activities",
    rows: `
⚽ soccer ball
🏀 basketball
🏈 american football
⚾ baseball
🥎 softball
🎾 tennis
🏐 volleyball
🏉 rugby football
🥏 flying disc
🎱 pool 8 ball
🏓 ping pong
🏸 badminton
🏒 ice hockey
🏑 field hockey
🥍 lacrosse
🏏 cricket game
⛳ flag in hole
🏹 bow and arrow
🎣 fishing pole
🥊 boxing glove
🥋 martial arts uniform
🎿 skis
🛷 sled
🥌 curling stone
🎯 bullseye
🎳 bowling
🎮 video game
🕹️ joystick
🎲 game die
🧩 puzzle piece
♟️ chess pawn
🎭 performing arts
🎨 artist palette
🎬 clapper board
🎤 microphone
🎧 headphone
🎼 musical score
🎹 musical keyboard
🥁 drum
🎷 saxophone
🎺 trumpet
🎸 guitar
🎻 violin
🏆 trophy
🥇 1st place medal
🥈 2nd place medal
🥉 3rd place medal
🏅 sports medal
🎫 ticket
🎟️ admission tickets
`,
  },
  {
    id: "objects",
    label: "Objects",
    rows: `
⌚ watch
📱 mobile phone
💻 laptop
⌨️ keyboard
🖥️ desktop computer
🖨️ printer
🖱️ computer mouse
📷 camera
📸 camera with flash
🎥 movie camera
📞 telephone receiver
📺 television
📻 radio
🧭 compass
⏱️ stopwatch
⏰ alarm clock
🔋 battery
🔌 electric plug
💡 light bulb
🔦 flashlight
🕯️ candle
💸 money with wings
💵 dollar banknote
💰 money bag
💳 credit card
💎 gem stone
🔧 wrench
🔨 hammer
🛠️ hammer and wrench
⚙️ gear
🔫 water pistol
💣 bomb
🧨 firecracker
🔪 kitchen knife
🛡️ shield
🔮 crystal ball
💊 pill
💉 syringe
🩸 drop of blood
🩹 adhesive bandage
🧬 dna
🧪 test tube
🌡️ thermometer
🧹 broom
🧺 basket
🧻 roll of paper
🧼 soap
🔑 key
🗝️ old key
🚪 door
🪑 chair
🛏️ bed
🧸 teddy bear
🎁 wrapped gift
🎈 balloon
🎀 ribbon
🎊 confetti ball
🎉 party popper
✉️ envelope
📧 e-mail
📦 package
📝 memo
📌 pushpin
📍 round pushpin
📎 paperclip
📏 straight ruler
📐 triangular ruler
✂️ scissors
🔒 locked
🔓 unlocked
🔔 bell
🔕 bell with slash
`,
  },
  {
    id: "symbols",
    label: "Symbols",
    rows: `
✅ check mark button
❌ cross mark
⭕ hollow red circle
❓ question mark
❗ exclamation mark
‼️ double exclamation mark
⁉️ exclamation question mark
💤 zzz
💢 anger symbol
💥 collision
💫 dizzy
💦 sweat droplets
💨 dashing away
💬 speech balloon
🔥 fire
✨ sparkles
🌟 glowing star
⭐ star
🌈 rainbow
☀️ sun
🌙 crescent moon
⚡ high voltage
❄️ snowflake
💧 droplet
🌊 water wave
♻️ recycling symbol
⚠️ warning
🚫 prohibited
⛔ no entry
🔴 red circle
🟠 orange circle
🟡 yellow circle
🟢 green circle
🔵 blue circle
🟣 purple circle
⚫ black circle
⚪ white circle
🟤 brown circle
🔺 red triangle pointed up
🔻 red triangle pointed down
🏁 chequered flag
🚩 triangular flag
🏳️ white flag
🏴 black flag
🏳️‍🌈 rainbow flag
`,
  },
];

function parseGroup(id: string, label: string, rows: string): EmojiGroup {
  const emojis: EmojiEntry[] = [];
  for (const line of rows.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const space = trimmed.indexOf(" ");
    if (space <= 0) continue;
    emojis.push({ emoji: trimmed.slice(0, space), name: trimmed.slice(space + 1) });
  }
  return { id, label, emojis };
}

export const EMOJI_GROUPS: EmojiGroup[] = RAW_GROUPS.map((group) => parseGroup(group.id, group.label, group.rows));

const NAME_BY_EMOJI = new Map<string, string>();
for (const group of EMOJI_GROUPS) {
  for (const entry of group.emojis) NAME_BY_EMOJI.set(entry.emoji, entry.name);
}

export function emojiLabel(name: string): string {
  if (!name) return name;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function emojiName(emoji: string): string | null {
  return NAME_BY_EMOJI.get(emoji) ?? null;
}

export function searchEmoji(query: string): EmojiGroup[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return EMOJI_GROUPS;
  return EMOJI_GROUPS.map((group) => ({
    ...group,
    emojis: group.emojis.filter((entry) => {
      const haystack = `${entry.name} ${entry.emoji}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    }),
  })).filter((group) => group.emojis.length > 0);
}

/** Pinned emoji lead the row. Defaults fill the remaining slots. */
export function quickReactions(pinned: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const emoji of [...pinned, ...DEFAULT_REACTIONS]) {
    if (!emoji || seen.has(emoji)) continue;
    seen.add(emoji);
    out.push(emoji);
    if (out.length >= QUICK_REACTION_COUNT) break;
  }
  return out;
}

export function togglePin(pinned: readonly string[], emoji: string): string[] {
  if (!emoji) return [...pinned];
  if (pinned.includes(emoji)) return pinned.filter((item) => item !== emoji);
  return [emoji, ...pinned.filter((item) => item !== emoji)].slice(0, PIN_CAP);
}

export function placeEmojiPicker(
  menu: { left: number; right: number; top: number },
  anchorTop: number,
  width: number,
  height: number,
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const pad = 8;
  const gap = 6;
  let left = menu.right + gap;
  if (left + width > viewport.width - pad) left = menu.left - width - gap;
  if (left < pad) left = pad;
  if (left + width > viewport.width - pad) left = Math.max(pad, viewport.width - pad - width);
  let top = Math.min(anchorTop, menu.top);
  if (top + height > viewport.height - pad) top = viewport.height - pad - height;
  if (top < pad) top = pad;
  return { left, top };
}

const PIN_KEY = "z8l.pinnedReactions";

let pins: string[] | null = null;
const pinListeners = new Set<() => void>();

function readPins(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(PIN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, PIN_CAP);
  } catch {
    return [];
  }
}

function currentPins(): string[] {
  if (!pins) pins = readPins();
  return pins;
}

export function getPinnedReactions(): string[] {
  return currentPins();
}

/** Re-read pinned reactions after a remote settings apply. */
export function reloadPinnedReactions() {
  pins = readPins();
  for (const listener of pinListeners) listener();
}

export function subscribePinnedReactions(listener: () => void): () => void {
  pinListeners.add(listener);
  return () => pinListeners.delete(listener);
}

export function togglePinnedReaction(emoji: string) {
  const next = togglePin(currentPins(), emoji);
  pins = next;
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(next));
  } catch {
    /* the row still updates for this session */
  }
  for (const listener of pinListeners) listener();
}
