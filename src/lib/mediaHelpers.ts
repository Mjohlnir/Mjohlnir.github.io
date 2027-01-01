import {
  buildSeasonUniqueEpisodeCounts,
  countUniqueCompletedEpisodes,
  isStrongMovieOrSpecialWatchRow,
  normalizeCanonicalEpisodeTitle,
  normalizeProviderKey,
  normalizeSearchText,
  publishedAnimeCount,
} from '@/src/lib/progress';
import type {
  ActivityDateOverride,
  ActivityDateOverridesMap,
  ActivityItem,
  AniListMedia,
  AniListStaffCreditItem,
  AnimeCoverCacheItem,
  AnimeSeriesGroup,
  AnimeSeriesMetadata,
  ComicEntry,
  FuzzyDate,
  LibraryEntry,
  TmdbCoverCacheItem,
  TmdbMediaType,
  TmdbPersonCreditItem,
  WatchEvent,
} from '@/src/types/atlas';

export const STATUS_LABELS: Record<string, string> = {
  CURRENT: 'Em andamento',
  PLANNING: 'Planejado',
  COMPLETED: 'Concluído',
  PAUSED: 'Pausado',
  DROPPED: 'Abandonado',
  REPEATING: 'Revisitando',
};

export const MANGA_STATUS_LABELS: Record<string, string> = {
  CURRENT: 'Lendo',
  PLANNING: 'Planejado',
  COMPLETED: 'Concluído',
  PAUSED: 'Pausado',
  DROPPED: 'Abandonado',
  REPEATING: 'Relendo',
};

export const ANIME_STATUS_LABELS: Record<string, string> = {
  CURRENT: 'Assistindo',
  PLANNING: 'Planejado',
  COMPLETED: 'Concluído',
  PAUSED: 'Pausado',
  DROPPED: 'Abandonado',
  REPEATING: 'Reassistindo',
};

export const PUBLICATION_LABELS: Record<string, string> = {
  RELEASING: 'Publicando',
  FINISHED: 'Completo',
  NOT_YET_RELEASED: 'Não lançado',
  HIATUS: 'Em Hiato',
  CANCELLED: 'Cancelado',
};

export const PUBLICATION_FILTER_OPTIONS = [
  'Publicando',
  'Completo',
  'Em Hiato',
  'Cancelado',
] as const;

export const CRITICAL_DIMENSIONS = [
  'Arte',
  'História',
  'Ritmo',
  'Protagonista',
  'Evolução dos personagens',
  'Personagens secundários',
  'Começo',
  'Final',
  'Apego emocional',
] as const;

export const RELATION_LABELS: Record<string, string> = {
  ADAPTATION: 'Adaptação',
  SOURCE: 'Obra original',
  SEQUEL: 'Continuação',
  PREQUEL: 'Prequela',
  SIDE_STORY: 'História paralela',
  SPIN_OFF: 'Spin-off',
  ALTERNATIVE: 'Versão alternativa',
  CHARACTER: 'Personagens compartilhados',
  SUMMARY: 'Resumo',
  PARENT: 'Obra principal',
  OTHER: 'Outra relação',
  COMPILATION: 'Compilação',
  CONTAINS: 'Contém',
};

export const GENRE_LABELS: Record<string, string> = {
  Action: 'Ação',
  Adventure: 'Aventura',
  Comedy: 'Comédia',
  Drama: 'Drama',
  Ecchi: 'Ecchi',
  Fantasy: 'Fantasia',
  Hentai: 'Hentai',
  Horror: 'Terror',
  'Mahou Shoujo': 'Garota Mágica',
  Mecha: 'Mecha',
  Music: 'Música',
  Mystery: 'Mistério',
  Psychological: 'Psicológico',
  Romance: 'Romance',
  'Sci-Fi': 'Ficção Científica',
  'Slice of Life': 'Cotidiano',
  Sports: 'Esportes',
  Supernatural: 'Sobrenatural',
  Thriller: 'Suspense',
  'Martial Arts': 'Artes Marciais',
  Historical: 'Histórico',
  School: 'Escolar',
  Isekai: 'Isekai',
  Harem: 'Harém',
  'Boys Love': 'Boys Love',
  'Girls Love': 'Girls Love',
  Gourmet: 'Gastronomia',
  'Avant Garde': 'Vanguarda',
  'Award Winning': 'Premiado',
  Suspense: 'Suspense',
};

const GENRE_LABELS_LOWER: Record<string, string> = Object.fromEntries(
  Object.entries(GENRE_LABELS).map(([k, v]) => [k.toLowerCase(), v]),
);

export function translateGenre(genre?: string | null): string {
  if (!genre) return '';
  const trimmed = genre.trim();
  return GENRE_LABELS[trimmed] || GENRE_LABELS_LOWER[trimmed.toLowerCase()] || trimmed;
}

export const TAG_LABELS: Record<string, string> = {
  ...GENRE_LABELS,
  '4-koma': 'Tirinhas (4-koma)',
  Achromatic: 'Acromático',
  Achronological: 'Não Cronológico',
  'Achronological Order': 'Ordem Não Cronológica',
  Acrobatics: 'Acrobacia',
  Acting: 'Atuação',
  Adoption: 'Adoção',
  'Age Gap': 'Diferença de Idade',
  'Age Regression': 'Regressão de Idade',
  Agriculture: 'Agricultura',
  Alchemy: 'Alquimia',
  Aliens: 'Alienígenas',
  'Alternate Universe': 'Universo Alternativo',
  Amnesia: 'Amnésia',
  Anachronism: 'Anacronismo',
  'Ancient China': 'China Antiga',
  Angels: 'Anjos',
  Animals: 'Animais',
  Anthology: 'Antologia',
  'Anti-Hero': 'Anti-Herói',
  Archery: 'Arquearia',
  'Artificial Intelligence': 'Inteligência Artificial',
  Asexual: 'Assexual',
  Assassins: 'Assassinos',
  Astronomy: 'Astronomia',
  Athletics: 'Atletismo',
  Autobiographical: 'Autobiográfico',
  Aviation: 'Aviação',
  Badminton: 'Badminton',
  Band: 'Banda',
  Baseball: 'Beisebol',
  Basketball: 'Basquete',
  'Battle Royale': 'Battle Royale',
  Bisexual: 'Bissexual',
  Board: 'Jogos de Tabuleiro',
  'Board Game': 'Jogo de Tabuleiro',
  'Body Horror': 'Horror Corporal',
  'Body Swapping': 'Troca de Corpos',
  Boxing: 'Boxe',
  'Boys\' Love': 'Boys Love',
  Bullying: 'Bullying',
  Butler: 'Mordomo',
  Calligraphy: 'Caligrafia',
  Camping: 'Acampamento',
  Cannibalism: 'Canibalismo',
  'Card Battle': 'Batalha de Cartas',
  Cars: 'Carros',
  Centaur: 'Centauro',
  CGI: 'CGI',
  Chibi: 'Chibi',
  Chuunibyou: 'Chuunibyou',
  Circus: 'Circo',
  Classics: 'Clássicos',
  clone: 'Clone',
  Clone: 'Clonagem',
  Coastal: 'Costeiro',
  College: 'Faculdade',
  'Coming of Age': 'Amadurecimento',
  Conspiracy: 'Conspiração',
  Cooking: 'Culinária',
  Cosmic: 'Cósmico',
  'Cosmic Horror': 'Terror Cósmico',
  Cosplay: 'Cosplay',
  Cowboys: 'Faroeste',
  Crime: 'Crime',
  Crossdressing: 'Crossdressing',
  Crossover: 'Crossover',
  Cult: 'Culto',
  Cultivation: 'Cultivo Marcial',
  'Cute Girls Doing Cute Things': 'Cotidiano Fofo Feminino',
  Cyberpunk: 'Cyberpunk',
  Cyborg: 'Ciborgue',
  Cycling: 'Ciclismo',
  Dancing: 'Dança',
  'Dark Fantasy': 'Fantasia Sombria',
  Death: 'Morte',
  'Death Game': 'Jogo Mortal',
  Delinquents: 'Delinquentes',
  Demons: 'Demônios',
  Denpa: 'Denpa',
  Desert: 'Deserto',
  Detective: 'Detetive',
  Dinosaurs: 'Dinossauros',
  Disability: 'Deficiência',
  Dissociative: 'Identidades Dissociativas',
  'Dissociative Identities': 'Transtorno Dissociativo',
  Dragons: 'Dragões',
  Drawing: 'Desenho',
  Drugs: 'Drogas',
  Dullahan: 'Dullahan',
  Dungeon: 'Masmorra',
  Dystopian: 'Distópico',
  Economics: 'Economia',
  Educational: 'Educativo',
  Elf: 'Elfo',
  'Ensemble Cast': 'Elenco Coral',
  Environmental: 'Ambiental',
  Episodic: 'Episódico',
  Ero: 'Erótico',
  Espionage: 'Espionagem',
  Estranged: 'Relações Afastadas',
  Eunuchs: 'Eunucos',
  Exorcism: 'Exorcismo',
  Fairy: 'Fada',
  'Fairy Tale': 'Conto de Fadas',
  Family: 'Família',
  'Family Life': 'Vida Familiar',
  Fashion: 'Moda',
  'Female Harem': 'Harém Feminino',
  'Female Protagonist': 'Protagonista Feminina',
  Femboy: 'Femboy',
  Fencing: 'Esgrima',
  Firefighters: 'Bombeiros',
  Fishing: 'Pesca',
  Fitness: 'Fitness',
  Flash: 'Flash',
  Food: 'Gastronomia',
  Football: 'Futebol Americano',
  Foreign: 'Estrangeiro',
  'Found Family': 'Família Escolhida',
  'Full CGI': 'Totalmente em CGI',
  'Full Color': 'Colorido',
  Fugitive: 'Fugitivo',
  Gambling: 'Apostas',
  Gangs: 'Gangues',
  'Gender Bending': 'Troca de Gênero',
  Ghost: 'Fantasma',
  Goblin: 'Goblin',
  Gods: 'Deuses',
  Golf: 'Golfe',
  Gore: 'Violência Explícita',
  'Guns': 'Armas de Fogo',
  Gymnastics: 'Ginástica',
  Gyaru: 'Gyaru',
  Harem: 'Harém',
  'Henshin': 'Transformação',
  Heterosexual: 'Heterossexual',
  Hikikomori: 'Hikikomori',
  Historical: 'Histórico',
  Homeless: 'Sem-Teto',
  'Horizontal Scrolling': 'Leitura Horizontal',
  Horror: 'Terror',
  Ice: 'Patinação no Gelo',
  'Ice Skating': 'Patinação no Gelo',
  Idol: 'Idol',
  Isekai: 'Isekai',
  'Josei': 'Josei',
  Judo: 'Judô',
  Kaiju: 'Kaiju',
  Karuta: 'Karuta',
  Kemonomimi: 'Traços Animais',
  Kids: 'Infantil',
  Kingdom: 'Construção de Reino',
  'Kingdom Building': 'Construção de Reino',
  Kuudere: 'Kuudere',
  Language: 'Barreira Linguística',
  'Language Barrier': 'Barreira Linguística',
  LGBTQ: 'LGBTQ+',
  'LGBTQ+ Themes': 'Temas LGBTQ+',
  Literature: 'Literatura',
  'Love Triangle': 'Triângulo Amoroso',
  Mafia: 'Máfia',
  Magic: 'Magia',
  Mahjong: 'Mahjong',
  Maids: 'Empregadas',
  Makeover: 'Transformação Visual',
  'Male Harem': 'Harém Masculino',
  'Male Protagonist': 'Protagonista Masculino',
  Management: 'Gestão / Negócios',
  Manga: 'Mangá',
  Marriage: 'Casamento',
  'Martial Arts': 'Artes Marciais',
  Matriarchy: 'Matriarcado',
  Medicine: 'Medicina',
  Medieval: 'Medieval',
  Memory: 'Manipulação de Memória',
  'Memory Manipulation': 'Manipulação de Memória',
  Mermaid: 'Sereia',
  Meta: 'Metalinguagem',
  Military: 'Militar',
  Monster: 'Monstros',
  'Monster Boy': 'Garoto Monstro',
  'Monster Girl': 'Garota Monstro',
  Mopeds: 'Motonetas',
  Motorcycles: 'Motocicletas',
  Mountaineering: 'Alpinismo',
  'Multiple Protagonists': 'Múltiplos Protagonistas',
  Murder: 'Assassinato',
  Musical: 'Musical',
  Mythology: 'Mitologia',
  Necromancy: 'Necromancia',
  Nekomimi: 'Nekomimi',
  Ninja: 'Ninja',
  Noir: 'Noir',
  Nonfiction: 'Não Ficção',
  Nudity: 'Nudez',
  Nun: 'Freira',
  Office: 'Ambiente Corporativo',
  'Office Lady': 'Trabalhadora de Escritório',
  Oiran: 'Cortesã',
  'Omegaverse': 'Omegaverse',
  'Orphan': 'Órfão',
  Otaku: 'Cultura Otaku',
  'Otaku Culture': 'Cultura Otaku',
  Outdoor: 'Atividades ao Ar Livre',
  'Outdoor Activities': 'Atividades ao Ar Livre',
  Pandemic: 'Pandemia',
  Parenthood: 'Parentalidade',
  Parkour: 'Parkour',
  Parody: 'Paródia',
  'Philosophy': 'Filosofia',
  Photography: 'Fotografia',
  Pirates: 'Piratas',
  Poker: 'Pôquer',
  Police: 'Polícia',
  Politics: 'Política',
  Polyamorous: 'Poliamor',
  'Post-Apocalyptic': 'Pós-Apocalíptico',
  POV: 'Ponto de Vista',
  Pregnancy: 'Gravidez',
  'Primarily Adult Cast': 'Elenco Majoritariamente Adulto',
  'Primarily Child Cast': 'Elenco Infantil',
  'Primarily Female Cast': 'Elenco Majoritariamente Feminino',
  'Primarily Male Cast': 'Elenco Majoritariamente Masculino',
  'Primarily Teen Cast': 'Elenco Adolescente',
  Prison: 'Prisão',
  Proxy: 'Batalha por Procuração',
  'Proxy Battle': 'Batalha por Procuração',
  Psychopaths: 'Psicopatas',
  Puppetry: 'Marionetes',
  Quirky: 'Excêntrico',
  Racial: 'Conflito Racial',
  Real: 'Robôs Realistas',
  'Real Robot': 'Robôs Realistas',
  Rehabilitation: 'Reabilitação',
  Reincarnation: 'Reencarnação',
  Religion: 'Religião',
  Resurrection: 'Ressurreição',
  Return: 'Retorno no Tempo',
  Revenge: 'Vingança',
  Reverse: 'Harém Inverso',
  'Reverse Harem': 'Harém Inverso',
  Robots: 'Robôs',
  Rotoscoping: 'Rotoscopia',
  Royal: 'Realeza',
  'Royal Affairs': 'Intrigas da Realeza',
  Rugby: 'Rugby',
  Rural: 'Rural',
  Samurai: 'Samurai',
  Satire: 'Sátira',
  School: 'Escolar',
  'School Club': 'Clube Escolar',
  'Sci-Fi': 'Ficção Científica',
  Seinen: 'Seinen',
  Shapeshifting: 'Metamorfose',
  Ships: 'Navios',
  Shogi: 'Shogi',
  Shoujo: 'Shoujo',
  Shounen: 'Shounen',
  Skeleton: 'Esqueleto',
  Slapstick: 'Comédia Física',
  Slavery: 'Escravidão',
  Snowscape: 'Paisagem de Neve',
  Soccer: 'Futebol',
  'Social Gap': 'Desigualdade Social',
  'Soft Sci-Fi': 'Ficção Científica Leve',
  Software: 'Desenvolvimento de Software',
  'Software Development': 'Desenvolvimento de Software',
  Space: 'Espaço',
  'Space Opera': 'Ópera Espacial',
  Spearplay: 'Combate com Lança',
  Steampunk: 'Steampunk',
  Stop: 'Stop Motion',
  'Stop Motion': 'Stop Motion',
  Succubus: 'Súcubo',
  Suicide: 'Suicídio',
  Sumo: 'Sumô',
  Super: 'Superpoderes',
  'Super Power': 'Superpoderes',
  'Super Robot': 'Super Robôs',
  Superhero: 'Super-Heróis',
  Surfing: 'Surfe',
  Surreal: 'Comédia Surreal',
  'Surreal Comedy': 'Comédia Surreal',
  Survival: 'Sobrevivência',
  Swimming: 'Natação',
  Swordplay: 'Esgrima / Espadas',
  Table: 'Tênis de Mesa',
  'Table Tennis': 'Tênis de Mesa',
  Tanned: 'Pele Bronzeada',
  Teacher: 'Professor',
  'Teens\' Love': 'Romance Adolescente',
  Tennis: 'Tênis',
  Terrorism: 'Terrorismo',
  Theater: 'Teatro',
  Time: 'Viagem no Tempo',
  'Time Loop': 'Loop Temporal',
  'Time Manipulation': 'Manipulação Temporal',
  'Time Skip': 'Salto Temporal',
  Torture: 'Tortura',
  Tragedy: 'Tragédia',
  Trains: 'Trens',
  Transgender: 'Transgênero',
  Travel: 'Viagem',
  Triads: 'Tríades',
  Tsundere: 'Tsundere',
  Twins: 'Gêmeos',
  Urban: 'Urbano',
  'Urban Fantasy': 'Fantasia Urbana',
  Vampire: 'Vampiro',
  Video: 'Videogames',
  'Video Games': 'Videogames',
  Vikings: 'Vikings',
  Villainess: 'Vilã',
  'Virtual World': 'Mundo Virtual',
  Volleyball: 'Vôlei',
  Vtuber: 'VTuber',
  War: 'Guerra',
  Werewolf: 'Lobisomem',
  Witch: 'Bruxa',
  Work: 'Ambiente de Trabalho',
  Wrestling: 'Luta Livre',
  Writing: 'Escrita',
  Wuxia: 'Wuxia',
  Yakuza: 'Yakuza',
  Yandere: 'Yandere',
  'Youkai': 'Youkai',
  Yuri: 'Yuri',
  Zombie: 'Zumbi',
};

const TAG_LABELS_LOWER: Record<string, string> = Object.fromEntries(
  Object.entries(TAG_LABELS).map(([k, v]) => [k.toLowerCase(), v]),
);

export function translateTag(tag?: string | null): string {
  if (!tag) return '';
  const trimmed = tag.trim();
  return TAG_LABELS[trimmed] || TAG_LABELS_LOWER[trimmed.toLowerCase()] || trimmed;
}

export const MEDIA_FORMAT_LABELS: Record<string, string> = {
  MANGA: 'Mangá',
  ONE_SHOT: 'One-shot',
  NOVEL: 'Light Novel',
  TV: 'TV',
  TV_SHORT: 'TV (curta)',
  MOVIE: 'Filme',
  SPECIAL: 'Especial',
  OVA: 'OVA',
  ONA: 'ONA',
  MUSIC: 'Clipe musical',
};

export function formatMediaFormatLabel(format?: string | null): string {
  if (!format) return 'Não informado';
  const key = format.trim().toUpperCase();
  return MEDIA_FORMAT_LABELS[key] || format;
}

export const TAG_DESCRIPTIONS: Record<string, { description: string; wikiUrl?: string }> = {
  Iyashikei: {
    description:
      'Subgênero de slice of life japonês (em tradução livre, "cura" ou "tipo de cura"). Retrata personagens vivendo rotinas pacíficas em ambientes calmos e acolhedores, priorizando atmosfera e contemplação com efeito relaxante.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Iyashikei',
  },
  'Slice of Life': {
    description:
      'Obras focadas no cotidiano, nas relações do dia a dia e em pequenas situações realistas, sem depender de grandes conflitos épicos.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Slice_of_life',
  },
  Isekai: {
    description:
      'Histórias em que o protagonista é transportado, invocado ou reencarna em um mundo paralelo ou de fantasia com regras próprias.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Isekai',
  },
  Cyberpunk: {
    description:
      'Ficção científica ambientada em futuros de alta tecnologia e forte desigualdade social ("high tech, low life"), frequentemente envolvendo megacorporações e cibernética.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Cyberpunk',
  },
  Mecha: {
    description:
      'Obras centradas em robôs gigantes pilotados ou máquinas de combate avançadas, muitas vezes misturando ação com política e drama militar.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Mecha',
  },
  Seinen: {
    description:
      'Demografia editorial japonesa voltada ao público jovem adulto e adulto, permitindo temas mais maduros, complexos ou realistas.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Seinen',
  },
  Shounen: {
    description:
      'Demografia editorial voltada originalmente ao público juvenil masculino, famosa por ação, amizade, superação e grandes jornadas.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Shonen',
  },
  Shoujo: {
    description:
      'Demografia editorial voltada ao público juvenil feminino, com grande foco em relações interpessoais, emoções e amadurecimento.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Shojo',
  },
  Josei: {
    description:
      'Demografia editorial voltada ao público feminino adulto, com romances, dramas e rotinas tratados de forma mais realista e madura.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Josei',
  },
  CGDCT: {
    description:
      'Sigla para "Cute Girls Doing Cute Things": obras leves e descontraídas centradas em um grupo de amigas em clubes escolares, hobbies ou viagens.',
  },
  'Found Family': {
    description:
      'Narrativas em que personagens sem laços de sangue formam uma família escolhida, criando vínculos profundos de apoio e pertencimento.',
  },
  'Coming of Age': {
    description:
      'Histórias de amadurecimento que acompanham o crescimento emocional, as escolhas e as descobertas dos personagens na transição de fase da vida.',
  },
  'Time Loop': {
    description:
      'Tramas em que um personagem revive repetidamente o mesmo período de tempo até resolver um mistério, conflito ou destino específico.',
  },
  'Time Skip': {
    description:
      'Salto temporal significativo dentro da narrativa, mostrando os personagens e o mundo transformados após meses ou anos.',
  },
  'Time Manipulation': {
    description:
      'Obras em que controlar, pausar, acelerar ou viajar no tempo é peça central da trama ou dos poderes dos personagens.',
  },
  Conspiracy: {
    description:
      'Enredos movidos por tramas secretas, organizações ocultas, manipulação de informações e revelações progressivas.',
  },
  'Memory Manipulation': {
    description:
      'Histórias em que memórias são apagadas, alteradas, implantadas ou roubadas como eixo do conflito.',
  },
  'Ensemble Cast': {
    description:
      'Obra com vários personagens de destaque equilibrados, em vez de concentrar quase toda a narrativa em um único protagonista.',
  },
  'Female Protagonist': {
    description:
      'Narrativa conduzida principalmente pelo ponto de vista e jornada de uma protagonista feminina.',
  },
  'Male Protagonist': {
    description:
      'Narrativa conduzida principalmente pelo ponto de vista e jornada de um protagonista masculino.',
  },
  Magic: {
    description:
      'Universos em que feitiçaria, sistemas mágicos ou artes arcanas estruturam o mundo, os conflitos ou a profissão dos personagens.',
  },
  Witch: {
    description:
      'Histórias que têm bruxas, feiticeiras ou aprendizes de magia como figura central da narrativa.',
  },
  'Post-Apocalyptic': {
    description:
      'Ambientação após o colapso da civilização (por guerra, desastre natural ou epidemia), explorando sobrevivência e reconstrução.',
  },
  Dystopian: {
    description:
      'Retrata sociedades opressivas, vigilância extrema ou futuros deteriorados que servem de crítica social ou política.',
  },
  Urban: {
    description:
      'Histórias fortemente enraizadas no ambiente das cidades, seus bairros, cotidiano noturno ou dinâmicas urbanas.',
  },
  Tragedy: {
    description:
      'Narrativas marcadas por perdas profundas, escolhas irreversíveis e grande impacto emocional.',
  },
  Superpower: {
    description:
      'Obras com personagens dotados de habilidades sobre-humanas ou poderes especiais em confronto ou convivência.',
  },
  Philosophy: {
    description:
      'Histórias que convidam à reflexão sobre sentido da vida, ética, existência, crenças e natureza humana.',
  },
  Psychology: {
    description:
      'Explora a mente humana, traumas, motivações internas e tensões emocionais ou comportamentais.',
  },
  Psychological: {
    description:
      'Explora a mente humana, traumas, motivações internas e jogos mentais entre personagens.',
  },
  Astronomy: {
    description:
      'Obras em que o céu, os astros, observatórios ou a história da ciência astronômica desempenham papel central.',
  },
  Religion: {
    description:
      'Narrativas que abordam fé, instituições religiosas, mitologias ou conflitos entre dogma e descoberta.',
  },
  Food: {
    description:
      'Culinária, preparo de pratos e a experiência de compartilhar refeições são parte central do encanto da obra.',
  },
  Cooking: {
    description:
      'Obras centradas em chefs, receitas, competições gastronômicas ou a rotina de cozinhar.',
  },
  Iyashi: {
    description:
      'Obra de ritmo tranquilo e atmosfera reconfortante, feita para acalmar e acolher o público.',
  },
  Idol: {
    description:
      'Gênero focado em artistas pop (idols), ensaios, bastidores da indústria do entretenimento e superação nos palcos.',
  },
  'Card Battle': {
    description:
      'Narrativas estruturadas em torno de jogos de cartas estratégicos, duelos e torneios.',
  },
  Survival: {
    description:
      'Personagens precisam sobreviver em ambientes hostis, ilhas desertas ou situações extremas com recursos limitados.',
  },
  Revenge: {
    description:
      'O enredo é impulsionado pela busca por vingança ou justiça pessoal após uma perda ou traição.',
  },
  Politics: {
    description:
      'Envolve disputas de poder, diplomacia, intrigas de corte ou decisões governamentais.',
  },
  Military: {
    description:
      'Obras ambientadas em exércitos, academias militares, operações táticas ou cenários de guerra.',
  },
  Historical: {
    description:
      'Histórias situadas em períodos reais do passado ou fortemente inspiradas em contextos históricos.',
  },
  Mystery: {
    description:
      'Enredos centrados em enigmas, desaparecimentos, investigações e pistas reveladas aos poucos.',
  },
  Detective: {
    description:
      'Obras conduzidas por detetives ou investigadores desvendando crimes e casos complexos.',
  },
  Crime: {
    description:
      'Tramas ligadas a investigações criminais, submundo, máfia, golpes ou conflitos fora da lei.',
  },
  Fantasy: {
    description:
      'Universos imaginários com magia, criaturas míticas, reinos próprios ou regras sobrenaturais.',
  },
  'Sci-Fi': {
    description:
      'Ficção científica explorando tecnologia avançada, espaço, inteligência artificial e impactos sociais da ciência.',
  },
  Action: {
    description:
      'Ritmo dinâmico com lutas, perseguições, confrontos e cenas de grande energia física.',
  },
  Adventure: {
    description:
      'Jornadas por lugares desconhecidos, exploração, descobertas e desafios ao longo do caminho.',
  },
  Comedy: {
    description:
      'Obras voltadas ao humor, situações inusitadas, paródia ou interações engraçadas entre personagens.',
  },
  Drama: {
    description:
      'Foco em conflitos emocionais, dilemas morais e desenvolvimento intenso de personagens.',
  },
  Romance: {
    description:
      'Histórias em que o relacionamento afetivo e a evolução romântica são o eixo principal.',
  },
  Horror: {
    description:
      'Busca provocar medo, tensão psicológica, desconforto ou atmosfera sobrenatural inquietante.',
  },
  Supernatural: {
    description:
      'Elementos além das leis naturais, como espíritos, maldições, demônios ou fenômenos paranormais.',
  },
  Thriller: {
    description:
      'Suspense constante, tensão crescente e reviravoltas que mantêm o público em alerta.',
  },
  Music: {
    description:
      'Histórias ligadas a bandas, instrumentos, composição musical e a paixão pela música.',
  },
  Sports: {
    description:
      'Obras centradas em competições esportivas, treinos, trabalho em equipe e superação.',
  },
  'Rural': {
    description:
      'Ambientação no campo, pequenas vilas ou áreas rurais, destacando a vida longe dos grandes centros urbanos.',
  },
  'Outdoor': {
    description:
      'Atividades ao ar livre como acampamento, trilhas, pesca e contato direto com a natureza.',
  },
  Camping: {
    description:
      'Obras que celebram acampamentos, fogueiras, viagens e o prazer de estar em meio à natureza.',
  },
  Travel: {
    description:
      'Narrativas focadas em deslocamento, descoberta de novas culturas, cidades e paisagens.',
  },
  Dungeon: {
    description:
      'Histórias ambientadas em masmorras, labirintos subterrâneos ou ruínas repletas de armadilhas, monstros, tesouros e exploração tática em grupo.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Dungeon_crawl',
  },
  'Dark Fantasy': {
    description:
      'Fantasia marcada por atmosferas sombrias, violência, dilemas morais cinzentos e mundos hostis ou trágicos.',
  },
  Demons: {
    description:
      'Narrativas com demônios, entidades infernais ou pactos sobrenaturais como elemento central dos conflitos.',
  },
  Dragons: {
    description:
      'Histórias que destacam dragões — como ameaças lendárias, aliados antigos ou parte essencial da mitologia do mundo.',
  },
  Elf: {
    description:
      'Obras com elfos, geralmente retratados como seres longevos ligados à magia, florestas e passagens lentas do tempo.',
  },
  Goblin: {
    description:
      'Narrativas que incluem goblins como criaturas hostis, povos fantásticos ou foco de jornadas de sobrevivência.',
  },
  Monster: {
    description:
      'Histórias que giram em torno de criaturas fantásticas, monstros humanos ou convivência entre espécies diferentes.',
  },
  'Monster Girl': {
    description:
      'Obras com personagens femininas de origem mítica ou monstruosa (como lâmias, harpias ou slimes), em fantasia ou comédia.',
  },
  Ghost: {
    description:
      'Enredos que envolvem espíritos, assombrações, assuntos inacabados e conexões entre vivos e mortos.',
  },
  Vampire: {
    description:
      'Obras sobre vampiros, imortalidade, sede de sangue e os dilemas sombrios ou românticos da vida noturna.',
  },
  Zombie: {
    description:
      'Histórias focadas em mortos-vivos, surtos biológicos e a luta humana por sobrevivência diante do colapso social.',
  },
  Youkai: {
    description:
      'Entidades do folclore japonês — espíritos, monstros e seres sobrenaturais que habitam rios, montanhas, templos ou cidades.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Y%C5%8Dkai',
  },
  Swordplay: {
    description:
      'Destaca duelos de espadas, técnicas marciais com lâminas e combates coreografados entre espadachins.',
  },
  'Martial Arts': {
    description:
      'Obras centradas em artes marciais, disciplina física, estilos de luta, mestres e torneios.',
  },
  Samurai: {
    description:
      'Histórias sobre guerreiros samurais, honra, katana, códigos de conduta (bushidō) e o Japão feudal.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Samurai',
  },
  Ninja: {
    description:
      'Foco em espionagem, furtividade, técnicas secretas e batalhas ágeis inspiradas nos shinobi japoneses.',
  },
  Pirates: {
    description:
      'Aventuras marítimas envolvendo tripulações piratas, navegação, ilhas misteriosas e busca por liberdade ou tesouros.',
  },
  War: {
    description:
      'Retrata conflitos armados em larga escala, estratégias militares e os custos humanos da guerra.',
  },
  School: {
    description:
      'Ambientação escolar (ensino fundamental, médio ou internatos), explorando amizade, rotina estudantil e crescimento.',
  },
  'School Club': {
    description:
      'Histórias centradas em atividades extracurriculares, clubes de arte, música, esportes ou hobbies compartilhados.',
  },
  Work: {
    description:
      'Obras ambientadas no mercado de trabalho, carreiras adultas, bastidores profissionais e relações entre colegas.',
  },
  Harem: {
    description:
      'Estrutura narrativa em que vários personagens demonstram interesse romântico pelo mesmo protagonista.',
  },
  'Reverse Harem': {
    description:
      'Variação em que uma protagonista feminina é cortejada por diversos pretendentes masculinos.',
  },
  'Love Triangle': {
    description:
      'Conflito afetivo centrado em três personagens cujos sentimentos criam tensão, escolhas e dilemas emocionais.',
  },
  Reincarnation: {
    description:
      'Personagens que renascem em uma nova vida ou época, frequentemente carregando memórias ou habilidades anteriores.',
  },
  Villainess: {
    description:
      'Subgênero em que a protagonista assume o papel da vilã de um romance ou jogo e tenta mudar seu destino.',
  },
  'Super Power': {
    description:
      'Personagens dotados de habilidades extraordinárias ou poderes sobrenaturais que moldam batalhas e sociedade.',
  },
  'Urban Fantasy': {
    description:
      'Mistura elementos mágicos, criaturas ou lendas com cenários urbanos contemporâneos.',
  },
  'Space Opera': {
    description:
      'Aventuras épicas pelo espaço sideral envolvendo frotas estelares, impérios galácticos e grandes conflitos.',
  },
  Steampunk: {
    description:
      'Ficção retrofuturista inspirada na era vitoriana e na tecnologia a vapor, engrenagens e dirigíveis.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Steampunk',
  },
  Noir: {
    description:
      'Atmosfera sombria e cínica de investigação criminal, frequentemente marcada por detetives, traições e sombras urbanas.',
  },
  Gore: {
    description:
      'Obras com representação explícita e gráfica de violência física, ferimentos ou terror visceral.',
  },
  Mythology: {
    description:
      'Narrativas baseadas em deuses, heróis, lendas antigas e cosmologias mitológicas de diferentes culturas.',
  },
  'Fairy Tale': {
    description:
      'Histórias com tom encantado, fábulas clássicas, reinos mágicos e símbolos típicos de contos de fadas.',
  },
  'Kingdom Building': {
    description:
      'Obras focadas na administração, economia, diplomacia e evolução de uma vila, feudo ou reino inteiro.',
  },
  Espionage: {
    description:
      'Tramas de agentes secretos, identidades falsas, infiltração e disputas silenciosas de inteligência.',
  },
  Mafia: {
    description:
      'Drama criminal envolvendo famílias mafiosas, lealdade, negócios ilícitos e disputas de território.',
  },
  Yakuza: {
    description:
      'Histórias sobre o submundo japonês, clãs tradicionais, códigos de honra e conflitos urbanos.',
  },
  Gambling: {
    description:
      'Enredos centrados em jogos de azar, blefes, risco extremo e duelos psicológicos por grandes apostas.',
  },
  Robots: {
    description:
      'Inclui autômatos, androides ou máquinas inteligentes como aliados, rivais ou questionamentos sobre humanidade.',
  },
  'Real Robot': {
    description:
      'Subgênero mecha que trata robôs como armamentos militares realistas sujeitos a logística, manutenção e política.',
  },
  'Super Robot': {
    description:
      'Subgênero mecha focado em robôs heroicos e fantásticos, golpes icônicos e grandes batalhas dramáticas.',
  },
  'Virtual World': {
    description:
      'Tramas situadas em realidades simuladas, jogos online imersivos ou mundos digitais com regras próprias.',
  },
  'Video Games': {
    description:
      'Histórias sobre videogames, e-sports, desenvolvimento de jogos ou aventuras inspiradas em RPGs e mecânicas lúdicas.',
  },
  Space: {
    description:
      'Ambientação cósmica explorando estações orbitais, planetas distantes, viagens interestelares e exploração espacial.',
  },
  Episodic: {
    description:
      'Narrativa dividida em episódios mais independentes, em que cada capítulo apresenta uma história fechada ou caso próprio.',
  },
  Parody: {
    description:
      'Sátira bem-humorada que brinca, exagera ou subverte clichês conhecidos de outros gêneros e obras.',
  },
  Satire: {
    description:
      'Usa ironia, humor ácido ou exagero para criticar costumes, instituições ou comportamentos sociais.',
  },
  Meta: {
    description:
      'Metalinguagem: a obra faz referência consciente a si mesma, às convenções do meio ou quebra a quarta parede.',
  },
  'Cute Girls Doing Cute Things': {
    description:
      'Obras leves e descontraídas centradas em um grupo de amigas em clubes escolares, hobbies ou viagens cotidianas.',
  },
  'Primarily Adult Cast': {
    description:
      'A maior parte dos personagens principais é adulta, permitindo abordar carreira, maturidade e responsabilidades reais.',
  },
  'Primarily Female Cast': {
    description:
      'O elenco central é composto majoritariamente por personagens femininas.',
  },
  'Primarily Male Cast': {
    description:
      'O elenco central é composto majoritariamente por personagens masculinos.',
  },
  'Primarily Teen Cast': {
    description:
      'O elenco central é formado majoritariamente por adolescentes em fase escolar ou de autodescoberta.',
  },
  'Primarily Child Cast': {
    description:
      'A história acompanha principalmente crianças, destacando sua perspectiva lúdica ou inocente sobre o mundo.',
  },
  'Multiple Protagonists': {
    description:
      'A trama se alterna entre mais de um protagonista com arcos próprios que se cruzam ao longo da história.',
  },
  'Otaku Culture': {
    description:
      'Explora a cultura fã de animes, mangás, videogames, eventos, colecionismo e bastidores desse universo.',
  },
  Tsundere: {
    description:
      'Arquétipo de personagem que inicialmente se mostra áspero ou reservado, mas revela um lado afetuoso com o tempo.',
  },
  Yandere: {
    description:
      'Arquétipo de personagem cuja afeição intensa se transforma em obsessão extrema ou comportamento perigoso.',
  },
  Kuudere: {
    description:
      'Arquétipo de personagem calmo, inexpressivo e racional por fora, que esconde emoções sinceras.',
  },
  Hikikomori: {
    description:
      'Retrata pessoas que vivem em isolamento social severo dentro de casa, abordando ansiedade e reintegração.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Hikikomori',
  },
  Orphan: {
    description:
      'Personagens que cresceram sem os pais e lidam com pertencimento, autonomia ou busca por família.',
  },
  Fugitive: {
    description:
      'Enredo movido por perseguição, fuga constante e tentativa de provar inocência ou sobreviver fora do alcance da lei.',
  },
  Slavery: {
    description:
      'Aborda servidão, opressão e lutas por liberdade em contextos históricos ou mundos de fantasia.',
  },
  Nudity: {
    description:
      'Contém cenas de nudez em contexto artístico, dramático, cômico ou maduro.',
  },
  'LGBTQ+ Themes': {
    description:
      'Explora identidades, afetos, desafios e representações LGBTQ+ como parte relevante da narrativa.',
  },
  Yuri: {
    description:
      'Gênero centrado em relacionamentos românticos ou vínculos afetivos profundos entre personagens femininas.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Yuri_(g%C3%AAnero)',
  },
  "Boys' Love": {
    description:
      'Gênero focado em relacionamentos românticos entre personagens masculinos.',
  },
  Medicine: {
    description:
      'Histórias centradas em médicos, hospitais, diagnósticos, ciência médica e dilemas éticos do cuidado.',
  },
  Photography: {
    description:
      'Obras ligadas à fotografia, câmeras, enquadramento e preservação de memórias visuais.',
  },
  Literature: {
    description:
      'Valoriza livros, bibliotecas, escrita literária, autores e a experiência da leitura.',
  },
  Trains: {
    description:
      'Explora ferrovias, viagens de trem e o encanto cotidiano ou nostálgico dos trajetos sobre trilhos.',
  },
  Motorcycles: {
    description:
      'Histórias centradas em motocicletas, estradas, liberdade de viagem ou competições sobre duas rodas.',
  },
  Fishing: {
    description:
      'Obras relaxantes ou esportivas ligadas à pesca, rios, lagos e contato paciente com a natureza.',
  },
  Mountaineering: {
    description:
      'Aventuras de escalada, trilhas de altitude e superação em montanhas.',
  },
  Snowscape: {
    description:
      'Ambientações dominadas por inverno rigoroso, paisagens nevadas e atmosfera silenciosa.',
  },
  'Anti-Hero': {
    description:
      'Protagonista de moral ambígua que adota métodos questionáveis e nem sempre age segundo o heroísmo tradicional.',
  },
  Amnesia: {
    description:
      'Obras em que a perda de memória motiva mistérios, redescoberta de identidade e reconstrução de laços.',
  },
  Afterlife: {
    description:
      'Tramas situadas após a morte, explorando espíritos, julgamentos, reencarnação ou despedidas.',
  },
  Alchemy: {
    description:
      'Sistemas mágicos ou científicos baseados em transmutação de elementos, poções e leis de troca equivalente.',
  },
  Assassins: {
    description:
      'Personagens que atuam como assassinos profissionais, lidando com contratos, sigilo e conflitos morais.',
  },
  Aliens: {
    description:
      'Narrativas com seres extraterrestres, primeiro contato, invasões ou convivência interplanetária.',
  },
  Angels: {
    description:
      'Envolve figuras celestiais, mensageiros divinos e conflitos entre planos sagrados e humanos.',
  },
  Anthropomorphism: {
    description:
      'Animais, objetos ou conceitos abstratos retratados com personalidade, fala e comportamento humanos.',
  },
  Animals: {
    description:
      'Obras que têm animais como companheiros essenciais, protagonistas ou tema central.',
  },
  'Battle Royale': {
    description:
      'Competição eliminatória de sobrevivência em que vários participantes lutam entre si até restar apenas um.',
  },
  Bullying: {
    description:
      'Aborda agressões, exclusão e assédio escolar ou social, assim como superação e empatia.',
  },
  College: {
    description:
      'Ambientação universitária focada em vida adulta inicial, independência, cursos e relacionamentos.',
  },
  Cosplay: {
    description:
      'Celebrando a arte de confeccionar figurinos e interpretar personagens de animes, jogos ou quadrinhos.',
  },
  Cultivation: {
    description:
      'Subgênero de fantasia oriental sobre treinar energia espiritual (qi) para evoluir em níveis sobre-humanos.',
  },
  Cyborg: {
    description:
      'Personagens com implantes cibernéticos ou corpos mecânicos, questionando os limites entre humano e máquina.',
  },
  'Death Game': {
    description:
      'Jogos de alto risco em que perder significa morrer, unindo estratégia, suspense e pressão psicológica.',
  },
  Delinquents: {
    description:
      'Histórias sobre jovens rebeldes, brigas de bairro, rivalidades escolares e laços de lealdade.',
  },
  Denpa: {
    description:
      'Obras com atmosfera psicológica excêntrica, paranóica ou desconectada da realidade cotidiana.',
  },
  Economics: {
    description:
      'Tramas que exploram comércio, moedas, mercados, negociação e gestão financeira.',
  },
  Exorcism: {
    description:
      'Combates e rituais para purificar espíritos malignos, maldições ou possessões.',
  },
  Fairy: {
    description:
      'Obras com fadas, espíritos da natureza e seres encantados de folclore europeu ou fantástico.',
  },
  'Family Life': {
    description:
      'Foca na convivência familiar, rotina doméstica, criação de filhos e afetos entre gerações.',
  },
  Fashion: {
    description:
      'Obras sobre estilismo, passarelas, design de roupas e expressão pessoal através do visual.',
  },
  Foreign: {
    description:
      'Histórias ambientadas fora do Japão ou centradas no encontro entre culturas e idiomas diferentes.',
  },
  Gods: {
    description:
      'Divindades antigas ou contemporâneas interferindo, convivendo ou sendo desafiadas por mortais.',
  },
  Guns: {
    description:
      'Ação armada com destaque para tiroteios, balística, mercenários ou operações táticas.',
  },
  'Language Barrier': {
    description:
      'Conflitos e conexões nascidos da dificuldade de comunicação entre povos que falam idiomas diferentes.',
  },
  Maids: {
    description:
      'Personagens que atuam como governantas ou criadas em mansões, cafés temáticos ou contextos históricos.',
  },
  Medieval: {
    description:
      'Ambientação inspirada na Idade Média, com castelos, cavaleiros, guildas e feudos.',
  },
  Murder: {
    description:
      'Tramas movidas por homicídios, investigação do culpado, álibis e revelação de motivos.',
  },
  Necromancy: {
    description:
      'Magias proibidas ou sobrenaturais ligadas a mortos, esqueletos e evocação de espíritos.',
  },
  Parenthood: {
    description:
      'Explora os desafios, emoções e transformações de criar e educar uma criança.',
  },
  Police: {
    description:
      'Obras focadas em investigações policiais, patrulhamento urbano e dilemas da justiça.',
  },
  Prison: {
    description:
      'Histórias passadas dentro de prisões, focando em sobrevivência, fugas ou reabilitação.',
  },
  'Proxy Battle': {
    description:
      'Confrontos em que mestres lutam por meio de criaturas, espíritos ou avatares invocados.',
  },
  'Royal Affairs': {
    description:
      'Intrigas palacianas, sucessão ao trono, casamentos políticos e jogos de poder na nobreza.',
  },
  Shapeshifting: {
    description:
      'Personagens capazes de transformar a própria forma física em animais, objetos ou outras pessoas.',
  },
  Skeleton: {
    description:
      'Obras protagonizadas por esqueletos ou mortos-vivos conscientes, geralmente em fantasia sombria ou comédia.',
  },
  Slapstick: {
    description:
      'Humor físico exagerado com quedas, perseguições e reações caricatas.',
  },
  'Social Gap': {
    description:
      'Tensões e relações atravessadas por grandes diferenças econômicas ou de classe social.',
  },
  'Soft Sci-Fi': {
    description:
      'Ficção científica mais focada em personagens, filosofia e sociedade do que em rigor técnico.',
  },
  Superhero: {
    description:
      'Heróis fantasiados ou superpoderosos protegendo cidades e lidando com identidades secretas.',
  },
  Terrorism: {
    description:
      'Conflitos dramáticos ou políticos envolvendo atentados, facções extremistas e segurança.',
  },
  Theater: {
    description:
      'Dramas e comédias centrados em companhias teatrais, atuação, roteiros e bastidores do palco.',
  },
  Vikings: {
    description:
      'Narrativas inspiradas em navegadores e guerreiros nórdicos, expedições marítimas e sagas antigas.',
  },
  Wrestling: {
    description:
      'Obras ligadas à luta livre, ringues, rivalidades teatrais e condicionamento físico.',
  },
  Wuxia: {
    description:
      'Ficção chinesa de artes marciais com heróis errantes, espadas, clãs e códigos de cavalaria.',
    wikiUrl: 'https://pt.wikipedia.org/wiki/Wuxia',
  },
  Gangs: {
    description:
      'Retrata grupos urbanos marginais, disputas territoriais, lealdade de rua e sobrevivência.',
  },
  Crime_Alias: {
    description: 'Tramas ligadas a investigações criminais e submundo.',
  },
  'Boys Love': {
    description:
      'Gênero focado em relacionamentos românticos entre personagens masculinos.',
  },
};

const TAG_DESCRIPTIONS_LOWER: Record<string, { description: string; wikiUrl?: string }> =
  Object.fromEntries(
    Object.entries(TAG_DESCRIPTIONS).flatMap(([k, v]) => {
      const entries: Array<[string, { description: string; wikiUrl?: string }]> = [
        [k.toLowerCase(), v],
      ];
      const ptLabel = TAG_LABELS[k];
      if (ptLabel && ptLabel.toLowerCase() !== k.toLowerCase()) {
        entries.push([ptLabel.toLowerCase(), v]);
      }
      return entries;
    }),
  );

export function getTagDescription(tag?: string | null): {
  description: string;
  wikiUrl?: string;
} | null {
  if (!tag) return null;
  const trimmed = tag.trim();
  const exact = TAG_DESCRIPTIONS[trimmed] || TAG_DESCRIPTIONS_LOWER[trimmed.toLowerCase()];
  if (exact) return exact;
  return null;
}

export function getTagWikipediaUrl(tag?: string | null): string {
  const info = getTagDescription(tag);
  if (info?.wikiUrl && isSafeHttpUrl(info.wikiUrl)) return info.wikiUrl;
  const label = translateTag(tag) || String(tag || '').trim();
  return `https://pt.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(label)}`;
}

const WESTERN_SYNONYM_ALLOWED_RE = /^[\x20-\x7e\u00c0-\u024f\u2018\u2019\u2013\u2014]+$/;
const ENGLISH_TITLE_CUE_RE =
  /\b(?:the|of|a|an|to|in|and|for|with|from|is|my|who|by|on|as|at|into|that|his|her|their|all|our|your|not|but|return|returned|returns|rise|sword|emperor|king|queen|prince|princess|lord|god|gods|master|hero|villain|knight|saint|demon|dragon|shadow|night|world|life|story|legend|chronicle|chronicles|academy|hunter|dungeon|tower|system|level|reborn|rebirth|reincarnated|regression|regressor)\b/gi;
const KOREAN_ROMAJI_CUE_RE =
  /\b[a-z]*(?:eul|reul|seuneun|hamkke|beop|segareul|gwiga|hyeol|cheonma|muryeok|geom|jang|gyeong|hwang|gwang|seong|jeong|ryong|myeong)\b/gi;

function isNonJapaneseEastAsianMedia(media: Partial<AniListMedia>): boolean {
  const origin = String(media.countryOfOrigin || '').trim().toUpperCase();
  if (origin === 'KR' || origin === 'CN' || origin === 'TW') return true;
  if (origin === 'JP') return false;
  const nativeTitle = String(media.title?.native || '');
  if (!nativeTitle) return false;
  const hasHangul = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(nativeTitle);
  if (hasHangul) return true;
  const hasKana = /[\u3040-\u30FF]/.test(nativeTitle);
  const hasHanzi = /[\u4E00-\u9FFF]/.test(nativeTitle);
  return hasHanzi && !hasKana;
}

export function pickBestEnglishSynonym(
  synonyms: string[] | null | undefined,
  romaji?: string | null,
): string | null {
  if (!Array.isArray(synonyms) || synonyms.length === 0) return null;
  const normRomaji = normalizeSearchText(romaji || '');
  let bestTitle: string | null = null;
  let bestScore = 0;

  for (const raw of synonyms) {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (clean.length <= 3 || !WESTERN_SYNONYM_ALLOWED_RE.test(clean)) continue;
    if (!/\s/.test(clean) || /^(the|a)\s?\d+$/i.test(clean)) continue;
    const normCand = normalizeSearchText(clean);
    if (normRomaji && normCand === normRomaji) continue;

    let score = 0;
    if (/['’]s\b/i.test(clean)) score += 4;
    const engMatches = new Set(
      (clean.match(ENGLISH_TITLE_CUE_RE) || []).map((w) => w.toLowerCase()),
    );
    score += engMatches.size * 3;
    const krMatches = clean.match(KOREAN_ROMAJI_CUE_RE) || [];
    score -= krMatches.length * 4;
    if (score > bestScore) {
      bestScore = score;
      bestTitle = clean;
    }
  }

  return bestTitle;
}

function isJapaneseMedia(media: Partial<AniListMedia>): boolean {
  const origin = String(media.countryOfOrigin || '').trim().toUpperCase();
  if (origin === 'JP') return true;
  if (origin === 'KR' || origin === 'CN' || origin === 'TW') return false;
  const nativeTitle = String(media.title?.native || '');
  if (!nativeTitle) return false;
  const hasHangul = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(nativeTitle);
  if (hasHangul) return false;
  return /[\u3040-\u30FF]/.test(nativeTitle);
}

export function normalizeKnownTitleVariant(raw?: string | null): string {
  return String(raw || '')
    .replace(/\bGin\s+Tama\b/gi, 'Gintama')
    .replace(/\bNanatsu\s+no\s+Maken\s+ga\s+Shihai\s+Suru\b/gi, 'Reign of the Seven Spellblades');
}

export function resolveMediaTitle(
  media?: Partial<AniListMedia> | null,
  aliases: Record<string, string> = {},
): string {
  if (!media) return 'Sem título';
  const manual = media.id != null ? aliases[String(media.id)] : undefined;
  if (manual) return normalizeKnownTitleVariant(manual);
  if (media.title?.english) return normalizeKnownTitleVariant(media.title.english);
  if (isNonJapaneseEastAsianMedia(media)) {
    const western = pickBestEnglishSynonym(media.synonyms, media.title?.romaji);
    if (western) return normalizeKnownTitleVariant(western);
  }
  return normalizeKnownTitleVariant(media.title?.romaji || media.title?.native || 'Sem título');
}

const TRAILING_YEAR_RE = /\s*\((19\d{2}|20\d{2})\)\s*$/;

export function extractExplicitTitleYear(raw?: string | null): number | null {
  if (!raw) return null;
  const m = String(raw).match(/\((19\d{2}|20\d{2})\)/);
  if (!m) return null;
  const year = Number(m[1]);
  return Number.isInteger(year) && year >= 1950 && year <= 2100 ? year : null;
}

export function extractGroupYearHint(
  group?: Pick<AnimeSeriesGroup, 'title' | 'rows'> | null,
  titleOverride?: string | null,
): number | null {
  const fromTitle = extractExplicitTitleYear(titleOverride || group?.title);
  if (fromTitle) return fromTitle;
  if (!group?.rows?.length) return null;
  const counts = new Map<number, number>();
  for (const r of group.rows) {
    const y = Number(r.production_year);
    if (Number.isInteger(y) && y >= 1950 && y <= 2100) {
      counts.set(y, (counts.get(y) || 0) + 1);
    }
  }
  if (!counts.size) return null;
  let bestYear: number | null = null;
  let bestCount = 0;
  let tie = false;
  for (const [y, c] of counts.entries()) {
    if (c > bestCount) {
      bestYear = y;
      bestCount = c;
      tie = false;
    } else if (c === bestCount) {
      tie = true;
    }
  }
  return tie ? null : bestYear;
}

export function extractGroupMaxEpisodeHint(
  rows?: Array<Pick<WatchEvent, 'episode' | 'series_total_episodes'>> | null,
): number | null {
  if (!Array.isArray(rows) || !rows.length) return null;
  let maxEp = 0;
  for (const r of rows) {
    const total = Number(r.series_total_episodes);
    if (Number.isFinite(total) && total > maxEp) maxEp = Math.round(total);
    const ep = Number(r.episode);
    if (Number.isFinite(ep) && ep > maxEp) maxEp = Math.round(ep);
  }
  return maxEp > 0 ? maxEp : null;
}

function getMediaReleaseYear(media?: Partial<AniListMedia> | null): number | null {
  const y = Number(media?.seasonYear || media?.startDate?.year);
  return Number.isInteger(y) && y >= 1950 && y <= 2100 ? y : null;
}

function normalizeDisplayTitleBase(raw?: string | null): string {
  return normalizeSearchText(String(raw || '').replace(TRAILING_YEAR_RE, '').trim());
}

/**
 * Identifica títulos base compartilhados por 2+ obras distintas (remakes/homônimos,
 * ex.: Hunter x Hunter 1999 vs 2011) com anos de lançamento diferentes.
 */
export function buildAmbiguousMediaTitleKeys(
  entries: Array<Pick<LibraryEntry, 'media'> | Partial<AniListMedia>> = [],
  aliases: Record<string, string> = {},
): Set<string> {
  const byTitle = new Map<string, Set<string>>();
  for (const item of entries) {
    const media = (item && 'media' in item ? item.media : item) as Partial<AniListMedia> | undefined;
    if (!media) continue;
    const baseTitle = resolveMediaTitle(media, aliases);
    const key = normalizeDisplayTitleBase(baseTitle);
    if (!key) continue;
    const id = media.id != null ? String(media.id) : `${key}:${getMediaReleaseYear(media) ?? 'na'}`;
    const year = getMediaReleaseYear(media);
    const set = byTitle.get(key) ?? new Set<string>();
    set.add(`${id}:${year ?? 'na'}`);
    byTitle.set(key, set);
  }
  const ambiguous = new Set<string>();
  for (const [key, members] of byTitle.entries()) {
    const distinctIds = new Set<string>();
    const distinctYears = new Set<string>();
    for (const token of members) {
      const [id, year] = token.split(':');
      distinctIds.add(id);
      if (year && year !== 'na') distinctYears.add(year);
    }
    if (distinctIds.size >= 2 && distinctYears.size >= 2) {
      ambiguous.add(key);
    }
  }
  return ambiguous;
}

/**
 * Identifica títulos base compartilhados por 2+ grupos de streaming distintos
 * (séries/filmes/animes) com anos de lançamento diferentes, para exibir "(AAAA)".
 */
export function buildAmbiguousWatchGroupTitleKeys(
  groups: Array<Pick<AnimeSeriesGroup, 'id' | 'title' | 'rows'>> = [],
  metadataMap: Record<string, AnimeSeriesMetadata | undefined> = {},
  tmdbCache?: Record<
    string,
    | {
        title?: string | null;
        ptTitle?: string | null;
        originalTitle?: string | null;
        englishTitle?: string | null;
        year?: number | null;
        unmatched?: boolean;
      }
    | undefined
  > | null,
  animeCache?: Record<
    string,
    Pick<AnimeCoverCacheItem, 'title' | 'seasonYear' | 'unmatched'> | undefined
  > | null,
  aliases: Record<string, string> = {},
): Set<string> {
  const byTitle = new Map<string, Set<string>>();

  const extractYear = (
    group: Pick<AnimeSeriesGroup, 'id' | 'title' | 'rows'>,
    rawTitle: string,
  ): number | null => {
    const tmdb = tmdbCache?.[group.id];
    if (tmdb && !tmdb.unmatched && Number.isInteger(Number(tmdb.year))) {
      const y = Number(tmdb.year);
      if (y >= 1888 && y <= 2100) return y;
    }
    const anime = animeCache?.[group.id];
    if (anime && !anime.unmatched && Number.isInteger(Number(anime.seasonYear))) {
      const y = Number(anime.seasonYear);
      if (y >= 1888 && y <= 2100) return y;
    }
    const rowYear = (group.rows || []).find(
      (r) =>
        typeof r.production_year === 'number' &&
        r.production_year >= 1888 &&
        r.production_year <= 2100,
    )?.production_year;
    if (rowYear) return rowYear;
    const match = rawTitle.match(TRAILING_YEAR_RE);
    if (match) {
      const y = Number(match[1] ?? match[0].replace(/\D+/g, ''));
      if (y >= 1888 && y <= 2100) return y;
    }
    return null;
  };

  for (const group of groups) {
    if (!group || isUnidentifiedWatchTitle(group.title)) continue;
    const meta = metadataMap[group.id];
    const tmdb = tmdbCache?.[group.id];
    const anime = animeCache?.[group.id];
    const rawTitle =
      meta?.customTitle?.trim() ||
      (!tmdb?.unmatched && (tmdb?.ptTitle || tmdb?.title || tmdb?.englishTitle)) ||
      (!anime?.unmatched && anime?.title) ||
      group.title ||
      '';
    const aliased = aliases[rawTitle] || rawTitle;
    const key = normalizeDisplayTitleBase(aliased);
    if (!key) continue;
    const year = extractYear(group, rawTitle) ?? extractYear(group, group.title);
    const set = byTitle.get(key) ?? new Set<string>();
    set.add(`${group.id}::${year ?? 'na'}`);
    byTitle.set(key, set);
  }

  const ambiguous = new Set<string>();
  for (const [key, members] of byTitle.entries()) {
    const distinctIds = new Set<string>();
    const distinctYears = new Set<string>();
    for (const token of members) {
      const sep = token.lastIndexOf('::');
      const id = sep >= 0 ? token.slice(0, sep) : token;
      const year = sep >= 0 ? token.slice(sep + 2) : 'na';
      distinctIds.add(id);
      if (year && year !== 'na') distinctYears.add(year);
    }
    if (distinctIds.size >= 2 && distinctYears.size >= 2) {
      ambiguous.add(key);
    }
  }
  return ambiguous;
}

/**
 * Retorna o título de exibição adicionando "(AAAA)" apenas quando houver ambiguidade
 * confirmada de nome exato entre obras distintas (ex.: Hunter x Hunter (1999) vs (2011)).
 */
export function resolveMediaDisplayTitle(
  media?: Partial<AniListMedia> | null,
  aliases: Record<string, string> = {},
  ambiguousTitleKeys?: Set<string> | null,
): string {
  const base = resolveMediaTitle(media, aliases);
  if (!media || !ambiguousTitleKeys?.size) return base;
  if (TRAILING_YEAR_RE.test(base)) return base;
  const key = normalizeDisplayTitleBase(base);
  if (!key || !ambiguousTitleKeys.has(key)) return base;
  const year = getMediaReleaseYear(media);
  return year ? `${base} (${year})` : base;
}

export function translateStaffRole(role?: string | null): string {
  const raw = String(role || '').trim();
  if (!raw) return '';
  if (/^story\s*&\s*art$/i.test(raw)) return 'História e Arte';
  if (/^original\s*story$/i.test(raw)) return 'História original';
  if (/^original\s*creator$/i.test(raw)) return 'Criador original';
  if (/^story$/i.test(raw)) return 'História';
  if (/^art$/i.test(raw)) return 'Arte';
  if (/^illustrator$/i.test(raw)) return 'Ilustração';
  if (/^author$/i.test(raw)) return 'Autor';
  if (/^writer$/i.test(raw)) return 'Roteiro';
  if (/^assistant$/i.test(raw)) return 'Assistente';
  if (/^editing$/i.test(raw)) return 'Edição';
  if (/^director$/i.test(raw)) return 'Direção';
  return raw
    .replace(/^Story Assistance/i, 'Assistência de história')
    .replace(/^Translator/i, 'Tradutor')
    .replace(/^Lettering/i, 'Letrista')
    .replace(/^Editing/i, 'Edição')
    .replace(/^Assistant/i, 'Assistente');
}

export function resolveCreators(media?: Partial<AniListMedia> | null): {
  summary: string;
  names: string[];
  hasStaff: boolean;
} {
  const edges = (media?.staff?.edges || []).filter((e) => e?.node?.name?.full);
  if (!edges.length) {
    const studios = (media?.studios?.nodes || []).map((s) => s.name).filter(Boolean);
    if (studios.length) {
      return {
        summary: studios.slice(0, 2).join(', '),
        names: studios,
        hasStaff: true,
      };
    }
    return { summary: 'Autoria não informada no AniList', names: [], hasStaff: false };
  }

  const allNames = [...new Set(edges.map((e) => e.node?.name?.full?.trim() || '').filter(Boolean))];
  const isAssist = (role: string) => /assist/i.test(role);

  const storyAndArtEdges = edges.filter(
    (e) => /story\s*&\s*art/i.test(e.role || '') && !isAssist(e.role || ''),
  );
  const directStoryEdges = edges.filter(
    (e) =>
      /\b(story|author|writer)\b/i.test(e.role || '') &&
      !/original/i.test(e.role || '') &&
      !isAssist(e.role || ''),
  );
  const originalStoryEdges = edges.filter(
    (e) => /original\s*(story|creator|work)/i.test(e.role || '') && !isAssist(e.role || ''),
  );
  const storyEdges = directStoryEdges.length ? directStoryEdges : originalStoryEdges;
  const artEdges = edges.filter(
    (e) => /\b(art|illustrator)\b/i.test(e.role || '') && !isAssist(e.role || ''),
  );
  const directorEdges = edges.filter(
    (e) => /\bdirector\b/i.test(e.role || '') && !isAssist(e.role || ''),
  );

  const parts: string[] = [];
  const usedNames = new Set<string>();
  const addPart = (name: string | null | undefined, label?: string) => {
    const clean = name?.trim();
    if (!clean) return;
    const text = label ? `${clean} (${label})` : clean;
    if (!parts.includes(text)) {
      parts.push(text);
    }
    usedNames.add(clean);
  };

  for (const edge of storyAndArtEdges.slice(0, 2)) {
    addPart(edge.node?.name?.full, 'História e Arte');
  }

  if (storyEdges.length && artEdges.length) {
    const primaryStory = storyEdges[0];
    const primaryArt =
      artEdges.find((a) => a.node?.name?.full?.trim() !== primaryStory.node?.name?.full?.trim()) ||
      artEdges[0];
    if (
      primaryStory.node?.name?.full?.trim() &&
      primaryStory.node.name.full.trim() === primaryArt.node?.name?.full?.trim()
    ) {
      addPart(primaryStory.node.name.full, 'História e Arte');
    } else {
      addPart(primaryStory.node?.name?.full, 'História');
      addPart(primaryArt.node?.name?.full, 'Arte');
    }
  } else if (storyEdges.length) {
    for (const edge of storyEdges.slice(0, 2)) {
      addPart(edge.node?.name?.full, 'História');
    }
  } else if (artEdges.length) {
    for (const edge of artEdges.slice(0, 2)) {
      addPart(edge.node?.name?.full, 'Arte');
    }
  }

  if (directorEdges.length) {
    for (const edge of directorEdges.slice(0, 2)) {
      addPart(edge.node?.name?.full, 'Direção');
    }
  }

  if (!parts.length) {
    for (const edge of edges.slice(0, 2)) {
      const full = edge.node?.name?.full?.trim();
      const role = translateStaffRole(edge.role);
      addPart(full, role || undefined);
    }
  }

  return {
    summary: parts.join(' · ') || 'Autoria não informada no AniList',
    names: allNames,
    hasStaff: allNames.length > 0,
  };
}

export function normalizeCriticalDimensions(
  raw: Record<string, unknown> | null | undefined,
): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10 || String(v).trim() === '') continue;
    if (/^[0-8]$/.test(k)) {
      const name = CRITICAL_DIMENSIONS[Number(k)];
      if (name) out[name] = n;
    } else if ((CRITICAL_DIMENSIONS as readonly string[]).includes(k)) {
      out[k] = n;
    }
  }
  return out;
}

export function getCriticalMean(
  raw: Record<string, unknown> | null | undefined,
): number | null {
  const norm = normalizeCriticalDimensions(raw);
  const vals = Object.values(norm);
  return vals.length ? computeMean(vals) : null;
}

export function resolveCoverUrl(media?: Partial<AniListMedia> | null): string {
  const raw =
    media?.coverImage?.extraLarge || media?.coverImage?.large || media?.coverImage?.medium || '';
  return isSafeHttpUrl(raw) ? raw : '';
}

export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function classifyMangaOrigin(media?: Partial<AniListMedia> | null): string {
  if (!media) return 'Outro';
  if (media.countryOfOrigin === 'KR') return 'Manhwa / webtoon';
  if (media.countryOfOrigin === 'CN' || media.countryOfOrigin === 'TW') return 'Manhua';
  if (media.countryOfOrigin === 'JP') return 'Mangá';
  return media.format || 'Outro';
}

export function publicationLabel(status?: string | null): string {
  if (!status) return 'Não informado';
  return PUBLICATION_LABELS[status] || status;
}

export function resolveEffectivePublicationStatus(
  media?: Partial<AniListMedia> | null,
  source?: { publication_status?: string | null } | null,
): string | null {
  const aniStatus = media?.status ?? null;
  const extStatus = source?.publication_status ?? null;
  if (!aniStatus) return extStatus;
  if (aniStatus === 'FINISHED' || aniStatus === 'CANCELLED') {
    return aniStatus;
  }
  if (aniStatus === 'RELEASING' && extStatus) {
    return extStatus;
  }
  return extStatus || aniStatus;
}

export function fuzzyToDate(d?: FuzzyDate | null): Date | null {
  if (!d?.year) return null;
  return new Date(d.year, (d.month || 1) - 1, d.day || 1);
}

export type EffectiveActivityInput =
  | {
      entry?: Partial<LibraryEntry> | null;
      rows?: Array<Partial<WatchEvent> & { playhead_ms?: number | null }> | null;
      group?: Pick<AnimeSeriesGroup, 'id' | 'rows' | 'latestDate'> | null;
      activities?: ActivityItem[] | null;
      latestActivityByMediaId?: Map<number, number> | null;
      activityCreatedAt?: number | null;
      syncedAt?: string | number | null;
      importedAt?: string | number | null;
      fetchedAt?: string | number | null;
      createdAt?: string | number | null;
      updated_at?: string | number | null;
    }
  | Partial<LibraryEntry>
  | (Partial<WatchEvent> & { playhead_ms?: number | null })
  | Pick<AnimeSeriesGroup, 'id' | 'rows' | 'latestDate'>
  | null
  | undefined;

function toUnixSeconds(raw?: number | null): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // Normalize milliseconds to seconds if an epoch-ms number slips in
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}

function parseIsoActivitySeconds(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
}

/**
 * Compara duas datas ISO por timestamp real (Date.parse), evitando bugs de ordenação
 * lexicográfica entre formatos/fusos diferentes (ex.: `Z` vs. `-03:00` ou `YYYY-MM-DD`).
 */
export function pickLaterIsoDate(current: string, candidate?: string | null): string {
  const next = typeof candidate === 'string' ? candidate.trim() : '';
  if (!next) return current;
  if (!current) return next;
  const currentMs = Date.parse(current);
  const nextMs = Date.parse(next);
  if (Number.isFinite(currentMs) && Number.isFinite(nextMs)) {
    return nextMs > currentMs ? next : current;
  }
  return next > current ? next : current;
}

/**
 * Retorna a data ISO real usada na ordenação "Assistidos recentemente" de um grupo:
 * prioriza a linha mais recente com atividade válida (completed ou playhead > 0) e
 * cai para `group.latestDate` apenas quando nenhuma linha possui timestamp válido (Camada 2).
 */
export function getGroupEffectiveActivityDate(
  group?: Pick<AnimeSeriesGroup, 'rows' | 'latestDate'> | null,
): string {
  if (!group) return '';
  let bestTs = 0;
  let bestDate = '';
  for (const r of group.rows || []) {
    const ts = getWatchEventActivityTimestamp(r);
    if (ts > 0 && r.date) {
      if (ts > bestTs || (ts === bestTs && pickLaterIsoDate(bestDate, r.date) !== bestDate)) {
        bestTs = ts;
        bestDate = r.date;
      }
    }
  }
  return bestDate || group.latestDate || '';
}

/**
 * Timestamp (segundos Unix) específico para ordenação "Assistidos recentemente" na aba
 * Séries/Filmes (e no diagnóstico correspondente). Mantém `getWatchEventActivityTimestamp`
 * e a aba Animes intactos: prioriza atividade real (`completed === true` ou `playhead > 0`)
 * e, somente quando nenhuma linha do grupo tiver esse sinal (`ts === 0`), usa a última data
 * válida registrada no histórico do grupo via `pickLaterIsoDate`.
 */
export function getWatchGroupSortTimestamp(
  group?: Pick<AnimeSeriesGroup, 'id' | 'rows' | 'latestDate'> | null,
): number {
  if (!group) return 0;
  const strictTs = getEffectiveActivityTimestamp({ group });
  if (strictTs > 0) return strictTs;
  let latestDate = '';
  for (const r of group.rows || []) {
    if (r.date) {
      latestDate = pickLaterIsoDate(latestDate, r.date);
    }
  }
  if (!latestDate && group.latestDate) {
    latestDate = group.latestDate;
  }
  return parseIsoActivitySeconds(latestDate);
}

/**
 * Data ISO correspondente a `getWatchGroupSortTimestamp` para exibição alinhada no card.
 */
export function getWatchGroupSortDate(
  group?: Pick<AnimeSeriesGroup, 'rows' | 'latestDate'> | null,
): string {
  if (!group) return '';
  let latestRowDate = '';
  for (const r of group.rows || []) {
    if (r.date) {
      latestRowDate = pickLaterIsoDate(latestRowDate, r.date);
    }
  }
  return getGroupEffectiveActivityDate(group) || latestRowDate || group.latestDate || '';
}

export function buildActivityDateOverrideKeyForManga(anilistId: number): string {
  return `manga:${anilistId}`;
}

export function buildActivityDateOverrideKeyForAnime(anilistId: number): string {
  return `anime:${anilistId}`;
}

export function buildActivityDateOverrideKeyForGroup(groupId: string): string {
  return `group:${groupId}`;
}

export function normalizeActivityOverrideDate(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ym = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (ym) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return `${ym[1]}-${ym[2]}-01`;
    }
    return null;
  }
  const br = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (br) {
    const day = Number(br[1]);
    const month = Number(br[2]);
    const year = Number(br[3]);
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const candidate = `${br[3]}-${mm}-${dd}`;
    const parsed = new Date(`${candidate}T12:00:00Z`);
    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day
    ) {
      return null;
    }
    return candidate;
  }
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!ymd) return null;
  const year = Number(ymd[1]);
  const month = Number(ymd[2]);
  const day = Number(ymd[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const candidate = `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  const parsed = new Date(`${candidate}T12:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return candidate;
}

export function applyActivityDateOverride(params: {
  baseTs: number;
  baseDate?: string;
  override?: ActivityDateOverride | null;
}): {
  ts: number;
  date: string;
  mode: 'auto' | 'manual' | 'past';
  isOverridden: boolean;
} {
  const { baseTs, baseDate = '', override } = params;
  if (override?.mode === 'past') {
    return {
      ts: 0,
      date: '',
      mode: 'past',
      isOverridden: true,
    };
  }
  if (override?.mode === 'manual') {
    const normalized = normalizeActivityOverrideDate(override.date);
    if (normalized) {
      const ts = Math.floor(Date.parse(`${normalized}T12:00:00Z`) / 1000);
      if (Number.isFinite(ts) && ts > 0) {
        return {
          ts,
          date: normalized,
          mode: 'manual',
          isOverridden: true,
        };
      }
    }
  }
  return {
    ts: Number.isFinite(baseTs) && baseTs > 0 ? baseTs : 0,
    date: baseDate || '',
    mode: 'auto',
    isOverridden: false,
  };
}

export function formatOverrideDateShort(iso?: string | null): string {
  const normalized = normalizeActivityOverrideDate(iso);
  if (!normalized) return '';
  const [y, m, d] = normalized.split('-');
  return `${d}/${m}/${y}`;
}

export type BulkWatchedSeverity = 'normal_binge' | 'high';

export interface BulkWatchedBatchItem {
  groupId: string;
  title: string;
  provider: string;
  isJellyfin: boolean;
  batchDate: string;
  itemCount: number;
  totalRows: number;
  latestBatchTs: number;
  severity: BulkWatchedSeverity;
  isLatestActivityBulk: boolean;
}

export interface BulkWatchedBatchSummary {
  count: number;
  jellyfinCount: number;
  highSeverityCount: number;
  normalBingeCount: number;
  items: BulkWatchedBatchItem[];
  byGroupId: Record<string, BulkWatchedBatchItem>;
}

/**
 * Detecta grupos de streaming (priorizando Jellyfin) com suspeita de "mark as watched" em lote:
 * >= minBatchSize episódios/registros na mesma obra e no mesmo dia do calendário sem playhead > 0.
 * Não apaga nem modifica nenhum evento original.
 */
export function detectBulkWatchedStreamingBatches(
  groups: AnimeSeriesGroup[],
  options?: {
    minBatchSize?: number;
    overrides?: ActivityDateOverridesMap;
    titleByGroupId?: Record<string, string>;
  },
): BulkWatchedBatchSummary {
  const minBatchSize = Math.max(2, options?.minBatchSize ?? 3);
  const titleByGroupId = options?.titleByGroupId;
  const items: BulkWatchedBatchItem[] = [];
  const byGroupId: Record<string, BulkWatchedBatchItem> = {};

  for (const group of groups || []) {
    if (!group || !Array.isArray(group.rows) || group.rows.length < minBatchSize) continue;

    // Agrupa por dia YYYY-MM-DD apenas registros sem playhead positivo
    const dayBuckets = new Map<
      string,
      { count: number; jellyfinCount: number; providerCounts: Map<string, number>; maxTs: number }
    >();
    let latestGroupDay = '';

    for (const row of group.rows) {
      const rawDate = typeof row?.date === 'string' ? row.date.trim() : '';
      const dayMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
      if (!dayMatch) continue;
      const day = dayMatch[1];
      if (!latestGroupDay || day > latestGroupDay) {
        latestGroupDay = day;
      }

      const playheadVal = Number(
        (row as Partial<WatchEvent> & { playhead_ms?: number | null }).playhead ??
          (row as Partial<WatchEvent> & { playhead_ms?: number | null }).playhead_ms ??
          0,
      );
      const hasPositivePlayhead = Number.isFinite(playheadVal) && playheadVal > 0;
      if (hasPositivePlayhead) continue;

      const provider = String(row.provider || 'crunchyroll').trim().toLowerCase() || 'crunchyroll';
      const bucket = dayBuckets.get(day) || {
        count: 0,
        jellyfinCount: 0,
        providerCounts: new Map<string, number>(),
        maxTs: 0,
      };
      bucket.count += 1;
      if (provider === 'jellyfin') bucket.jellyfinCount += 1;
      bucket.providerCounts.set(provider, (bucket.providerCounts.get(provider) || 0) + 1);
      const ts = parseIsoActivitySeconds(rawDate);
      if (ts > bucket.maxTs) bucket.maxTs = ts;
      dayBuckets.set(day, bucket);
    }

    let bestDay = '';
    let bestBucket: {
      count: number;
      jellyfinCount: number;
      providerCounts: Map<string, number>;
      maxTs: number;
    } | null = null;

    for (const [day, bucket] of dayBuckets.entries()) {
      if (bucket.count < minBatchSize) continue;
      const isBetter =
        !bestBucket ||
        (bucket.jellyfinCount > 0 && bestBucket.jellyfinCount === 0) ||
        (bucket.jellyfinCount > 0 === (bestBucket.jellyfinCount > 0) &&
          (day > bestDay || (day === bestDay && bucket.count > bestBucket.count)));
      if (isBetter) {
        bestDay = day;
        bestBucket = bucket;
      }
    }

    if (!bestBucket || !bestDay) continue;

    // Resolve provedor predominante do lote (priorizando jellyfin em empate)
    let primaryProvider = 'jellyfin';
    if (bestBucket.jellyfinCount === 0) {
      let topCount = -1;
      for (const [prov, cnt] of bestBucket.providerCounts.entries()) {
        if (cnt > topCount) {
          topCount = cnt;
          primaryProvider = prov;
        }
      }
    }

    const severity: BulkWatchedSeverity = bestBucket.count >= 10 ? 'high' : 'normal_binge';

    const entry: BulkWatchedBatchItem = {
      groupId: group.id,
      title: (titleByGroupId?.[group.id] || group.title || group.id).trim(),
      provider: primaryProvider,
      isJellyfin: bestBucket.jellyfinCount > 0,
      batchDate: bestDay,
      itemCount: bestBucket.count,
      totalRows: group.rows.length,
      latestBatchTs: bestBucket.maxTs,
      severity,
      // Apenas anomalias reais (severity === 'high') perdem peso em "Assistidos recentemente".
      isLatestActivityBulk: severity === 'high' && bestDay === latestGroupDay,
    };
    items.push(entry);
    byGroupId[group.id] = entry;
  }

  items.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    if (a.isLatestActivityBulk !== b.isLatestActivityBulk) return a.isLatestActivityBulk ? -1 : 1;
    if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
    if (a.isJellyfin !== b.isJellyfin) return a.isJellyfin ? -1 : 1;
    if (b.latestBatchTs !== a.latestBatchTs) return b.latestBatchTs - a.latestBatchTs;
    return a.title.localeCompare(b.title, 'pt-BR');
  });

  return {
    count: items.length,
    jellyfinCount: items.filter((x) => x.isJellyfin).length,
    highSeverityCount: items.filter((x) => x.severity === 'high').length,
    normalBingeCount: items.filter((x) => x.severity === 'normal_binge').length,
    items,
    byGroupId,
  };
}

/**
 * Timestamp real (segundos Unix) de um evento de streaming.
 * Só conta atividade quando há episódio/obra assistido (completed === true)
 * ou progresso avançado (playhead / playhead_ms > 0) com data válida.
 * Ignora syncedAt, importedAt, fetchedAt, createdAt de cache e updated_at do banco.
 */
export function getWatchEventActivityTimestamp(
  row?: (Partial<WatchEvent> & { playhead_ms?: number | null }) | null,
): number {
  if (!row) return 0;
  const playheadVal = Number(row.playhead ?? row.playhead_ms ?? 0);
  const hasProgress = Number.isFinite(playheadVal) && playheadVal > 0;
  const isCompleted =
    (row.completed as unknown) === true ||
    (row.completed as unknown) === 1 ||
    (typeof (row.completed as unknown) === 'string' &&
      ['true', '1'].includes(String(row.completed).trim().toLowerCase()));
  if (!isCompleted && !hasProgress) return 0;
  return parseIsoActivitySeconds(row.date);
}

/**
 * Mapeia o timestamp mais recente (segundos Unix) de ListActivity real do AniList por media.id.
 * Ignora entradas sem data válida ou sem status/progresso.
 */
export function buildLatestActivityByMediaId(
  activities?: ActivityItem[] | null,
): Map<number, number> {
  const map = new Map<number, number>();
  if (!Array.isArray(activities) || activities.length === 0) return map;
  for (const act of activities) {
    if (!act) continue;
    const mediaId = Number(act.media?.id);
    if (!Number.isFinite(mediaId) || mediaId <= 0) continue;
    const hasRealChange = Boolean(
      (typeof act.status === 'string' && act.status.trim()) ||
        (act.progress !== null && act.progress !== undefined && String(act.progress).trim() !== ''),
    );
    if (!hasRealChange) continue;
    const ts = toUnixSeconds(act.createdAt);
    if (ts <= 0) continue;
    const prev = map.get(mediaId) ?? 0;
    if (ts > prev) map.set(mediaId, ts);
  }
  return map;
}

function resolveAniListEntryActivityTs(
  entry?: Partial<LibraryEntry> | null,
  explicitActivityTs?: number | null,
  latestActivityByMediaId?: Map<number, number> | null,
  activities?: ActivityItem[] | null,
): number {
  let best = 0;
  const directActTs = toUnixSeconds(explicitActivityTs);
  if (directActTs > best) best = directActTs;

  if (!entry) return best;

  const mediaId = Number(entry.media?.id ?? entry.anilist_id);
  if (Number.isFinite(mediaId) && mediaId > 0) {
    if (latestActivityByMediaId) {
      const fromMap = toUnixSeconds(latestActivityByMediaId.get(mediaId));
      if (fromMap > best) best = fromMap;
    } else if (Array.isArray(activities) && activities.length > 0) {
      for (const act of activities) {
        if (!act || Number(act.media?.id) !== mediaId) continue;
        const hasRealChange = Boolean(
          (typeof act.status === 'string' && act.status.trim()) ||
            (act.progress !== null && act.progress !== undefined && String(act.progress).trim() !== ''),
        );
        if (!hasRealChange) continue;
        const ts = toUnixSeconds(act.createdAt);
        if (ts > best) best = ts;
      }
    }
  }

  const updatedTs = toUnixSeconds(entry.updatedAt);
  const completed = fuzzyToDate(entry.completedAt);
  let completedTs = 0;
  if (completed && Number.isFinite(completed.getTime())) {
    if (updatedTs > 0) {
      const updatedDate = new Date(updatedTs * 1000);
      const sameDay =
        updatedDate.getFullYear() === completed.getFullYear() &&
        updatedDate.getMonth() === completed.getMonth() &&
        updatedDate.getDate() === completed.getDate();
      completedTs = sameDay ? updatedTs : Math.floor(completed.getTime() / 1000);
    } else {
      completedTs = Math.floor(completed.getTime() / 1000);
    }
  }

  // Quando completedAt existe e é uma data válida, ele representa a data real em que foi visto:
  // ListActivity.createdAt recente (ex.: edição retroativa de Beyblade concluído em 2005) NÃO sobrescreve completedAt.
  // Streaming real mais novo continua prevalecendo em getEffectiveActivityTimestamp via Math.max(anilistTs, streamingTs).
  if (completedTs > 0) return completedTs;
  return best;
}

/**
 * Timestamp bruto de `entry.updatedAt` (segundos Unix) para uso EXCLUSIVO como
 * desempate interno da Camada 2 (itens sem atividade real) em `compareByActivityTimestampDesc`.
 */
export function getEntryFallbackUpdatedTs(entry?: Partial<LibraryEntry> | null): number {
  return toUnixSeconds(entry?.updatedAt);
}

/**
 * Helper único de timestamp efetivo de atividade real (segundos Unix) para ordenação "Mais recentes".
 * - Ignora sempre `syncedAt`, `importedAt`, `fetchedAt`, `createdAt` de cache e `updated_at` do banco.
 * - AniList: apenas `ListActivity.createdAt` e `completedAt` contam como atividade real (Camada 1);
 *   `mediaList.updatedAt` isolado é reservado exclusivamente ao desempate da Camada 2.
 * - Streaming: apenas linhas com `completed` verdadeiro (`true`/`"true"`/`1`) ou `playhead > 0` e `date` válida.
 */
export function getEffectiveActivityTimestamp(item: EffectiveActivityInput): number {
  if (!item || typeof item !== 'object') return 0;

  // Envelope unificado { entry?, group?, rows?, activities?, latestActivityByMediaId?, activityCreatedAt? }
  if (
    'entry' in item ||
    'group' in item ||
    'activities' in item ||
    'latestActivityByMediaId' in item ||
    'activityCreatedAt' in item ||
    ('rows' in item && !('id' in item))
  ) {
    const bag = item as {
      entry?: Partial<LibraryEntry> | null;
      rows?: Array<Partial<WatchEvent> & { playhead_ms?: number | null }> | null;
      group?: Pick<AnimeSeriesGroup, 'id' | 'rows' | 'latestDate'> | null;
      activities?: ActivityItem[] | null;
      latestActivityByMediaId?: Map<number, number> | null;
      activityCreatedAt?: number | null;
    };
    const anilistTs = resolveAniListEntryActivityTs(
      bag.entry,
      bag.activityCreatedAt,
      bag.latestActivityByMediaId,
      bag.activities,
    );
    let streamingTs = 0;
    const rows = Array.isArray(bag.rows)
      ? bag.rows
      : Array.isArray(bag.group?.rows)
        ? bag.group!.rows
        : [];
    for (const r of rows) {
      const ts = getWatchEventActivityTimestamp(r);
      if (ts > streamingTs) streamingTs = ts;
    }
    return Math.max(anilistTs, streamingTs);
  }

  // AnimeSeriesGroup direto (usa apenas rows reais; ignora latestDate bruto)
  if ('rows' in item && Array.isArray((item as AnimeSeriesGroup).rows)) {
    let streamingTs = 0;
    for (const r of (item as AnimeSeriesGroup).rows) {
      const ts = getWatchEventActivityTimestamp(r);
      if (ts > streamingTs) streamingTs = ts;
    }
    return streamingTs;
  }

  // WatchEvent individual
  if ('completed' in item || 'playhead' in item || 'playhead_ms' in item) {
    return getWatchEventActivityTimestamp(
      item as Partial<WatchEvent> & { playhead_ms?: number | null },
    );
  }

  // LibraryEntry individual (AniList)
  return resolveAniListEntryActivityTs(item as Partial<LibraryEntry>);
}

/**
 * Comparador decrescente em 2 camadas para "Mais recentes":
 * - Camada 1 (topo): itens com atividade real (ts > 0), ordenados por ts decrescente.
 * - Camada 2 (inferior): itens sem atividade real (ts === 0), usando fallbackUpdatedTs
 *   somente como desempate interno dessa camada inferior (nunca acima da Camada 1).
 * - Desempate final determinístico por ID.
 */
export function compareByActivityTimestampDesc(
  tsA: number,
  tsB: number,
  idA: string | number,
  idB: string | number,
  fallbackUpdatedTsA = 0,
  fallbackUpdatedTsB = 0,
): number {
  const realA = Number.isFinite(tsA) && tsA > 0 ? tsA : 0;
  const realB = Number.isFinite(tsB) && tsB > 0 ? tsB : 0;
  if (realA > 0 || realB > 0) {
    if (realA > 0 && realB === 0) return -1;
    if (realB > 0 && realA === 0) return 1;
    const diff = realB - realA;
    if (diff !== 0) return diff;
  } else {
    const fbA = Number.isFinite(fallbackUpdatedTsA) && fallbackUpdatedTsA > 0 ? fallbackUpdatedTsA : 0;
    const fbB = Number.isFinite(fallbackUpdatedTsB) && fallbackUpdatedTsB > 0 ? fallbackUpdatedTsB : 0;
    const fbDiff = fbB - fbA;
    if (fbDiff !== 0) return fbDiff;
  }
  return String(idA).localeCompare(String(idB), 'en', { numeric: true });
}

/**
 * Alias retrocompatível que delega para getEffectiveActivityTimestamp.
 */
export function resolveEntryEffectiveDateTs(entry?: Partial<LibraryEntry> | null): number {
  return getEffectiveActivityTimestamp({ entry });
}

export function formatFuzzyDate(d?: FuzzyDate | null): string {
  if (!d?.year) return '—';
  return `${String(d.day || 1).padStart(2, '0')}/${String(d.month || 1).padStart(2, '0')}/${d.year}`;
}

export function formatIsoDate(iso?: string | null): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

export function stripHtml(raw?: string | null): string {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeMean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function computeAffinity(media: AniListMedia, entries: LibraryEntry[]): number {
  return explainAffinity(media, entries).score;
}

export function explainAffinity(
  media: AniListMedia,
  entries: LibraryEntry[],
): {
  score: number;
  matchedGenres: string[];
  matchedTags: string[];
  reason: string;
} {
  const genreScores: Record<string, number[]> = {};
  const tagScores: Record<string, number[]> = {};

  for (const e of entries) {
    // Use well-rated or completed entries; avoid letting dropped/low-rated works pull up suggestions
    if (e.status === 'DROPPED' || (e.score > 0 && e.score < 5)) continue;
    const effectiveScore = e.score > 0 ? e.score : e.status === 'COMPLETED' ? 7.5 : 0;
    if (effectiveScore <= 0) continue;

    for (const g of e.media.genres || []) {
      (genreScores[g] ??= []).push(effectiveScore);
    }
    for (const t of (e.media.tags || []).slice(0, 6)) {
      if ((t.rank ?? 0) >= 60) {
        (tagScores[t.name] ??= []).push(effectiveScore);
      }
    }
  }

  const matchedGenres = (media.genres || []).filter((g) => genreScores[g]?.length);
  const matchedTags = (media.tags || [])
    .filter((t) => (t.rank ?? 0) >= 60 && tagScores[t.name]?.length)
    .map((t) => t.name)
    .slice(0, 3);

  const genreVals = matchedGenres.map((g) => computeMean(genreScores[g]));
  const tagVals = matchedTags.map((t) => computeMean(tagScores[t]));
  const combinedPersonal = [...genreVals, ...tagVals];

  const personal = combinedPersonal.length ? computeMean(combinedPersonal) : 5;
  const pub = (media.averageScore || 0) / 10;
  const pop = Math.min(10, Math.log10(Math.max(1, media.popularity || 1)) * 2);
  const year = media.seasonYear || media.startDate?.year || 0;
  // Gentle freshness adjustment so recent acclaimed releases appear alongside older classics
  const freshness =
    year >= 2022 ? 0.35 : year >= 2018 ? 0.2 : year >= 2010 ? 0.0 : year > 0 ? -0.15 : 0;
  const tagBonus = Math.min(0.3, matchedTags.length * 0.1);
  const score = 0.48 * personal + 0.4 * pub + 0.12 * pop + freshness + tagBonus;

  const reasons: string[] = [];
  if (matchedGenres.length) {
    reasons.push(`Gêneros afinados: ${matchedGenres.slice(0, 3).map(translateGenre).join(', ')}`);
  }
  if (matchedTags.length) {
    reasons.push(`Temas: ${matchedTags.slice(0, 2).map(translateTag).join(', ')}`);
  }
  if (media.averageScore) {
    reasons.push(`Comunidade ${media.averageScore}/100`);
  }

  return {
    score,
    matchedGenres,
    matchedTags,
    reason: reasons.join(' · ') || 'Baseado no perfil geral da coleção',
  };
}

export function isUnidentifiedWatchTitle(title?: string | null): boolean {
  const t = String(title || '').trim().toLowerCase();
  return (
    !t ||
    t === 'título não identificado' ||
    t === 'titulo nao identificado' ||
    t === 'sem título' ||
    t === 'sem titulo' ||
    t === 'sem identificação' ||
    t === 'sem identificacao'
  );
}

const NON_WORK_STANDALONE_SEASON_RE =
  /^(?:(?:t|s)\s*\d{1,2}|\d{1,2}\s*[ªº°]?\s*(?:temporada|temp\.?|season|parte?|vol\.?|volume|ep\.?|epis[oó]dio|episode)|(?:temporada|temp\.?|season|parte?|vol\.?|volume|epis[oó]dio|episode)\s*\d{1,3})$/i;

const NON_WORK_GENERIC_BROADCAST_RE =
  /^(?:ao\s+vivo|live|transmiss[aã]o(?:\s+ao\s+vivo)?|melhores\s+momentos|highlights?|resumo(?:\s+da\s+rodada)?|pr[eé][\s-]?jogo|p[oó]s[\s-]?jogo|reprise|coletiva(?:\s+de\s+imprensa)?|abertura(?:\s+da\s+rodada)?|encerramento(?:\s+da\s+rodada)?)$/i;

const NON_WORK_SPORTS_BROADCAST_RE =
  /(?:\bbrasileir[aã]o\b|\bcampeonato\s+(?:brasileiro|paulista|carioca|ga[uú]cho|mineiro|paranaense|catarinense|baiano|pernambucano|cearense|goiano)\b|\bcopa\s+(?:do\s+brasil|libertadores|sul[\s-]?americana|am[eé]rica|do\s+mundo|do\s+rei|italia|da\s+liga|inglesa)\b|\b(?:ta[cç]a\s+)?libertadores\b|\bsul[\s-]?americana\b|\bchampions\s+league\b|\beuropa\s+league\b|\bconference\s+league\b|\bpremier\s+league\b|\bla\s+liga\b|\bserie\s+a\s+(?:tim|italiana|brasileira|betano)\b|\bbundesliga\b|\bligue\s+1\b|\bpaulist[aã]o\b|\bcarioc[aã]o\b|\bgauch[aã]o\b|\beliminat[oó]rias\b|\bamistoso\b|\bf[oó]rmula\s*1\b|^f1(?:\s+(?:20\d{2}|gp|grande\s+pr[eê]mio|ao\s+vivo|classifica[cç][aã]o|treino|corrida)|$)|\bmotogp\b|\bindycar\b|\bstock\s+car\b|\bufc(?:\s+\d+|\s+fight\s+night|\s+ao\s+vivo|$)|^nba(?:\s|$)|^nfl(?:\s|$)|^nhl(?:\s|$)|^mlb(?:\s|$)|\broland\s+garros\b|\bwimbledon\b|\bus\s+open\b|\baustralian\s+open\b|\bjogos\s+ol[ií]mpicos\b|\bolimp[ií]adas\b|\bgrande\s+pr[eê]mio\s+d[aeo]\b|\bfutebol\s+ao\s+vivo\b)/i;

const NON_WORK_NEWS_PROGRAM_RE =
  /^(?:jornal\s+(?:nacional|hoje|da\s+globo|da\s+band|da\s+record|da\s+cultura|do\s+sbt|das\s+dez|local|regional)|bom\s+dia\s+(?:brasil|sp|rio|minas|ga[uú]cho|sc|pr|ba|pe|ce|s[aã]o\s+paulo)|sbt\s+brasil|globo\s+esporte|esporte\s+espetacular|jogo\s+aberto|os\s+donos\s+da\s+bola|balan[cç]o\s+geral|cidade\s+alerta|brasil\s+urgente|hora\s+um|redaç[aã]o\s+sportv|t[aá]\s+na\s+[aá]rea|sele[cç][aã]o\s+sportv|troca\s+de\s+passes|sportv\s+news|fant[aá]stico|domingo\s+espetacular)\b/i;

const NON_WORK_KNOWN_DOC_EXCEPTIONS_RE =
  /(?:drive\s+to\s+survive|dirigir\s+para\s+sobreviver|the\s+last\s+dance|arremesso\s+final|welcome\s+to\s+wrexham)/i;

/**
 * Identifies generic non-work noise titles (standalone season markers, sports
 * broadcasts, live TV news) so they are kept out of TMDB lookup and human
 * review queues. Leaves isUnidentifiedWatchTitle untouched for UI display logic.
 */
export function isNonWorkNoiseTitle(title?: string | null): boolean {
  const clean = String(title || '')
    .replace(/\s*\(\d{4}\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;
  if (NON_WORK_KNOWN_DOC_EXCEPTIONS_RE.test(clean)) return false;
  if (NON_WORK_STANDALONE_SEASON_RE.test(clean)) return true;
  if (NON_WORK_GENERIC_BROADCAST_RE.test(clean)) return true;
  if (NON_WORK_SPORTS_BROADCAST_RE.test(clean)) return true;
  if (NON_WORK_NEWS_PROGRAM_RE.test(clean)) return true;
  return false;
}

export function resolveWatchGroupTitle(
  group: Pick<AnimeSeriesGroup, 'id' | 'title'>,
  metadata?: AnimeSeriesMetadata | null,
  matchedMedia?: Partial<AniListMedia> | null,
  cached?: AnimeCoverCacheItem | null,
  aliases: Record<string, string> = {},
  ambiguousTitleKeys?: Set<string> | null,
): string {
  const withAmbiguousYear = (rawTitle: string): string => {
    if (!ambiguousTitleKeys?.size || TRAILING_YEAR_RE.test(rawTitle)) return rawTitle;
    const key = normalizeDisplayTitleBase(rawTitle);
    if (!key || !ambiguousTitleKeys.has(key)) return rawTitle;
    const year =
      getMediaReleaseYear(matchedMedia) ||
      (Number.isInteger(Number(cached?.seasonYear)) ? Number(cached?.seasonYear) : null);
    return year ? `${rawTitle} (${year})` : rawTitle;
  };
  if (metadata?.customTitle?.trim()) return withAmbiguousYear(metadata.customTitle.trim());
  if (matchedMedia) {
    const fromMedia = resolveMediaDisplayTitle(matchedMedia, aliases, ambiguousTitleKeys);
    if (!isUnidentifiedWatchTitle(fromMedia)) return fromMedia;
  }
  const isExplicitlyLinked = Boolean(
    (metadata?.anilistId && cached?.id && metadata.anilistId === cached.id) ||
      (metadata?.tmdbId && !cached?.id),
  );
  if (
    cached?.title &&
    !isUnidentifiedWatchTitle(cached.title) &&
    (isExplicitlyLinked ||
      isUnidentifiedWatchTitle(group.title) ||
      isCompatibleCachedAnimeMatch(
        group.title,
        cached.title,
        aliases,
        cached.id != null ? { id: cached.id } : null,
      ))
  ) {
    return withAmbiguousYear(cached.title);
  }
  if (!isUnidentifiedWatchTitle(group.title)) return withAmbiguousYear(group.title);
  return group.title || 'Título não identificado';
}

export function formatWatchEpisodeLabel(
  row?: Pick<WatchEvent, 'season' | 'episode' | 'title' | 'metadata'> | null,
): string {
  if (!row) return 'Episódio assistido';
  const hasSeason = typeof row.season === 'number' && Number.isFinite(row.season) && row.season > 0;
  const hasEp = typeof row.episode === 'number' && Number.isFinite(row.episode) && row.episode > 0;
  if (hasSeason && hasEp) return `T${row.season} · EP ${row.episode}`;
  if (hasEp) return `EP ${row.episode}`;
  const rawTitle = String(row.title || '').trim();
  const meaningfulTitle =
    rawTitle &&
    !/^(?:epis[oó]dio|episode|filme|movie|sem identifica[cç][aã]o|epis[oó]dio n[aã]o identificado)$/i.test(
      rawTitle,
    )
      ? rawTitle
      : '';
  if (hasSeason && meaningfulTitle) return `T${row.season} · ${meaningfulTitle}`;
  if (meaningfulTitle) return meaningfulTitle;
  if (hasSeason) return `Temporada ${row.season}`;
  return 'Episódio assistido';
}

const STREAMING_DEDUP_PROVIDERS = new Set(['netflix', 'primevideo', 'disneyplus', 'max']);

const RUNTIME_SEASON_PART_RE =
  /^(?:season|temporada|s|temp\.?|series|vol\.?|volume|part|parte|book|livro|chapter|capitulo|capítulo|limited series|minissérie|minisserie|collection|coleção|colecao)\s*(\d+)?$/i;

const RUNTIME_EPISODE_PREFIX_RE =
  /^(?:episode|episodio|episódio|ep\.?|chapter|capitulo|capítulo|part|parte)\s*(\d+)(?:\s*[-:.]\s*(.+))?$/i;

const RUNTIME_ORDINAL_EPISODE_PREFIX_RE =
  /^(\d{1,3})\s*[ªº°]\s*(?:noite|dia|parte|cap[ií]tulo|ato|ep\.?|epis[oó]dio|li[cç][aã]o|hist[oó]ria|vol\.?|round|fase|miss[aã]o|caso|turno|sess[aã]o|carta|p[aá]gina|festa|etapa|prova|rodada|batalha|n[ií]vel|level|night|day|act|chapter|episode|part)(?:\s*[-:–—.]\s*(.+))?$/i;

const RUNTIME_ENGLISH_ORDINAL_EPISODE_RE =
  /^(\d{1,3})(?:st|nd|rd|th)\s+(?:night|day|act|chapter|episode|part|lesson|case|mission|round|hour)(?:\s*[-:–—.]\s*(.+))?$/i;

function matchRuntimeEpisodePrefix(segment: string): { episode: number; title: string } | null {
  const clean = String(segment || '').trim();
  const m1 = clean.match(RUNTIME_EPISODE_PREFIX_RE);
  if (m1) return { episode: Number(m1[1]), title: (m1[2] || clean).trim() };
  const m2 = clean.match(RUNTIME_ORDINAL_EPISODE_PREFIX_RE);
  if (m2) return { episode: Number(m2[1]), title: (m2[2] || clean).trim() };
  const m3 = clean.match(RUNTIME_ENGLISH_ORDINAL_EPISODE_RE);
  if (m3) return { episode: Number(m3[1]), title: (m3[2] || clean).trim() };
  return null;
}

const RUNTIME_SEQUEL_MOVIE_SUFFIX_RE =
  /^(?:part|parte|vol\.?|volume|chapter|cap[ií]tulo|book|livro|act|ato|film|filme|movie|episode\s+[ivx]+|epis[oó]dio\s+[ivx]+)\b|^(?:ii|iii|iv|v|vi|\d+)$|^(?:reloaded|revolutions|resurrections|returns|forever|begins|rises|strikes back|revenge|redemption|origins|endgame|infinity war)$/i;

const FRANCHISE_MOVIE_PREFIX_RE =
  /^(?:the\s+)?(?:lord of the rings|senhor dos an[eé]is|hobbit|harry potter|fantastic beasts|animais fant[aá]sticos|star wars|guerra nas estrelas|indiana jones|pirates of the caribbean|piratas do caribe|avengers|vingadores|captain america|capit[aã]o am[eé]rica|iron man|homem de ferro|thor|guardians of the galaxy|guardi[oõ]es da gal[aá]xia|spider[\s-]?man|homem[\s-]?aranha|batman|dark knight|cavaleiro das trevas|justice league|liga da justi[cç]a|x[\s-]?men|deadpool|john wick|matrix|mission[\s:]*impossible|miss[aã]o[\s:]*imposs[ií]vel|fast(?:\s*&|\s+and)?\s*furious|velozes e furiosos|jurassic\s+(?:park|world)|terminator|exterminador do futuro|alien|predator|predador|back to the future|de volta para o futuro|godfather|poderoso chef[aã]o|toy story|shrek|kung fu panda|how to train your dragon|como treinar o seu drag[aã]o|despicable me|meu malvado favorito|ice age|era do gelo|madagascar|dune|duna|mad max|james bond|007|hunger games|jogos vorazes|twilight|crep[uú]sculo|conjuring|invoca[cç][aã]o do mal|insidious|sobrenatural|saw|jogos mortais|scream|p[aâ]nico|rocky|creed|rambo|die hard|duro de matar|planet of the apes|planeta dos macacos|transformers|ghostbusters|ca[cç]a[\s-]?fantasmas|men in black|homens de preto|bourne|taken|busca implac[aá]vel|kill bill|chronicles of narnia|cr[oô]nicas de n[aá]rnia|maze runner|divergent|divergente|sonic the hedgehog|super mario|frozen|cars|carros|finding nemo|procurando nemo|monsters,?\s*inc\.?|monstros s\.?a\.?|incredibles|incr[ií]veis)(?:\s+\d+)?$/i;

const NON_ANIME_LIVE_ACTION_RE = /\b(?:a s[eé]rie|live[\s-]?action|the live[\s-]?action)\b/i;

function collapseDuplicatedShowParts(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (prev && prev.toLowerCase() === part.toLowerCase()) continue;
    out.push(part);
  }
  return out;
}

function isKnownFranchiseMoviePrefix(prefix: string): boolean {
  const clean = normalizeSearchText(String(prefix || '').replace(/['’‘`]/g, ''))
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:the|a|an|o|os|as|le|la|les|el|los|las)\s+/i, '');
  if (!clean) return false;
  return FRANCHISE_MOVIE_PREFIX_RE.test(clean);
}

function parseStreamingCompoundShow(rawSeries: string): {
  seriesTitle: string;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  explicitSeries: boolean;
  prefixCandidate: string | null;
} {
  const raw = String(rawSeries || '').replace(/\s+/g, ' ').trim();
  if (!raw || !raw.includes(': ')) {
    return {
      seriesTitle: raw,
      season: null,
      episode: null,
      episodeTitle: null,
      explicitSeries: false,
      prefixCandidate: null,
    };
  }
  const parts = collapseDuplicatedShowParts(
    raw.split(/:\s+/).map((p) => p.trim()).filter(Boolean),
  );
  const joined = parts.join(': ');

  if (parts.length >= 4) {
    const s3 = parts[2].match(RUNTIME_SEASON_PART_RE);
    const e3 = parts[2].match(/(?:season|temporada|temp\.?)\s*(\d+)/i);
    if (s3 || e3) {
      const seasonNum = s3?.[1] ? Number(s3[1]) : e3?.[1] ? Number(e3[1]) : 1;
      const epRaw = parts.slice(3).join(': ');
      const epMatch = matchRuntimeEpisodePrefix(epRaw);
      return {
        seriesTitle: `${parts[0]}: ${parts[1]}`,
        season: seasonNum,
        episode: epMatch ? epMatch.episode : null,
        episodeTitle: epMatch ? epMatch.title : epRaw,
        explicitSeries: true,
        prefixCandidate: null,
      };
    }
  }

  if (parts.length >= 3) {
    const s2 = parts[1].match(RUNTIME_SEASON_PART_RE);
    if (s2) {
      const epRaw = parts.slice(2).join(': ');
      const epMatch = matchRuntimeEpisodePrefix(epRaw);
      return {
        seriesTitle: parts[0],
        season: s2[1] ? Number(s2[1]) : 1,
        episode: epMatch ? epMatch.episode : null,
        episodeTitle: epMatch ? epMatch.title : epRaw,
        explicitSeries: true,
        prefixCandidate: null,
      };
    }
    const ep2 = matchRuntimeEpisodePrefix(parts[1]);
    if (ep2) {
      const epRest = parts.slice(2).join(': ');
      return {
        seriesTitle: parts[0],
        season: 1,
        episode: ep2.episode,
        episodeTitle: (ep2.title !== parts[1] ? ep2.title : epRest || parts[1]).trim(),
        explicitSeries: true,
        prefixCandidate: null,
      };
    }
    const ep3 = matchRuntimeEpisodePrefix(parts[2]);
    if (ep3) {
      return {
        seriesTitle: parts[0],
        season: 1,
        episode: ep3.episode,
        episodeTitle: ep3.title,
        explicitSeries: true,
        prefixCandidate: null,
      };
    }
    const embeddedS2 = parts[1].match(/(?:season|temporada|temp\.?)\s*(\d+)/i);
    if (embeddedS2) {
      const epRaw = parts.slice(2).join(': ');
      const epMatch = matchRuntimeEpisodePrefix(epRaw);
      return {
        seriesTitle: parts[0],
        season: Number(embeddedS2[1]),
        episode: epMatch ? epMatch.episode : null,
        episodeTitle: epMatch ? epMatch.title : epRaw,
        explicitSeries: true,
        prefixCandidate: null,
      };
    }
    const lastPart = parts[parts.length - 1];
    const candidatePrefix = parts.slice(0, -1).join(': ');
    return {
      seriesTitle: joined,
      season: null,
      episode: null,
      episodeTitle: null,
      explicitSeries: false,
      prefixCandidate:
        RUNTIME_SEQUEL_MOVIE_SUFFIX_RE.test(lastPart) ||
        isKnownFranchiseMoviePrefix(parts[0]) ||
        isKnownFranchiseMoviePrefix(candidatePrefix)
          ? null
          : candidatePrefix,
    };
  }

  if (parts.length === 2) {
    const ep2 = matchRuntimeEpisodePrefix(parts[1]);
    if (ep2) {
      return {
        seriesTitle: parts[0],
        season: 1,
        episode: ep2.episode,
        episodeTitle: ep2.title,
        explicitSeries: true,
        prefixCandidate: null,
      };
    }
    return {
      seriesTitle: joined,
      season: null,
      episode: null,
      episodeTitle: null,
      explicitSeries: false,
      prefixCandidate:
        RUNTIME_SEQUEL_MOVIE_SUFFIX_RE.test(parts[1]) || isKnownFranchiseMoviePrefix(parts[0])
          ? null
          : parts[0],
    };
  }

  return {
    seriesTitle: joined,
    season: null,
    episode: null,
    episodeTitle: null,
    explicitSeries: false,
    prefixCandidate: null,
  };
}

const MOVIE_EDITION_PAREN_RE =
  /\s*\((?:(?:extended|theatrical|special|ultimate|collector'?s|anniversary|complete|deluxe|limited|bonus|diamond|platinum|signature|unrated|imax|remastered|restored|uncut|final)\s*(?:edition|cut|version|re-?release)?|director'?s\s+cut|vers[aã]o\s+(?:estendida|do\s+diretor)|edi[cç][aã]o\s+(?:estendida|especial|definitiva)|sem\s+cortes|dublado|legendado|dub(?:bed)?|leg|sub(?:bed|s)?|dual(?:\s*audio)?|multi(?:\s*(?:audio|sub|subs|lang))?|pt[\s._-]?br|br|eng(?:lish)?\s+(?:sub|dub|audio)|eng|4k(?:\s+uhd)?|uhd|fhd|hd|sd|hdr\d*\+?|dolby\s+vision|dv|3d|full\s*hd|2160p|1080p|720p|480p|bluray|blu-ray|bdrip|brrip|dvdrip|hdrip|web-?dl|web-?rip|hdtv|remux|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|divx|10bit|8bit|aac(?:\d\.\d)?|ac3|eac3|ddp?(?:5\.1|2\.0|7\.1)?|atmos|truehd|dts(?:-hd)?|flac|mp3|opus|original|bonus)\)\s*/gi;

const MOVIE_EDITION_SUFFIX_RE =
  /(?:\s*[-–—:,]\s*|\s+\(|\s+)(?:extended\s+(?:edition|cut|version)|theatrical\s+(?:edition|cut|version)|director'?s\s+cut|special\s+edition|ultimate\s+(?:edition|cut)|collector'?s\s+edition|anniversary\s+edition|complete\s+edition|deluxe\s+edition|limited\s+edition|bonus\s+edition|diamond\s+edition|platinum\s+edition|signature\s+edition|unrated(?:\s+edition|\s+cut)?|uncut|remastered|restored|final\s+cut|redux|imax(?:\s+edition)?|4k(?:\s+uhd|\s+remaster(?:ed)?)?|uhd|fhd|hdr\d*\+?|dolby\s+vision|dv|sdr|3d|full\s*hd|2160p|1080p|720p|480p|hd|sd|bdrip|brrip|dvdrip|hdrip|web-?dl|web-?rip|hdtv|remux|proper|repack|internal|amzn|nf|dsnp|hmax|atvp|pcok|hulu|bluray|blu-ray|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|divx|10bit|8bit|aac(?:\d\.\d)?|ac3|eac3|ddp?(?:5\.1|2\.0|7\.1)?|atmos|truehd|dts(?:-hd)?|flac|mp3|opus|dublado|legendado|dubbed|subbed|dual(?:\s+audio)?|multi(?:\s+(?:audio|sub|subs|lang))?|pt[\s._-]?br|dub|leg|subs?|eng|vers[aã]o\s+estendida|edi[cç][aã]o\s+estendida|vers[aã]o\s+do\s+diretor|edi[cç][aã]o\s+especial|edi[cç][aã]o\s+definitiva|sem\s+cortes|bonus\s+feature)(?:\))?\s*$/gi;

const RELEASE_TECH_TOKEN_RE =
  /\b(?:2160p|1080p|720p|480p|4k|uhd|fhd|hdr\d*\+?|dolby\s+vision|web-?dl|web-?rip|hdtv|blu-?ray|bd-?rip|br-?rip|dvd-?rip|hd-?rip|remux|proper|repack|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|divx|10bit|8bit|aac(?:\d\.\d)?|ac3|eac3|ddp?(?:5\.1|2\.0|7\.1)?|atmos|truehd|dts(?:-hd)?|flac|dual[\s._-]?audio|multi[\s._-]?(?:audio|sub|subs|lang)|pt[\s._-]?br|dublado|legendado|subbed|dubbed)\b/i;

const RELEASE_TRAILING_TECH_CUT_RE =
  /\s+(?:2160p|1080p|720p|480p|4k|uhd|fhd|hdr\d*\+?|dolby\s+vision|web-?dl|web-?rip|hdtv|blu-?ray|bd-?rip|br-?rip|dvd-?rip|hd-?rip|remux|proper|repack|internal|amzn|nf|dsnp|hmax|atvp|pcok|hulu|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|divx|10bit|8bit|aac(?:\d\.\d)?|ac3|eac3|ddp?(?:5\.1|2\.0|7\.1)?|atmos|truehd|dts(?:-hd)?|flac|mp3|opus|dual(?:[\s._-]+audio)?|multi(?:[\s._-]+(?:audio|sub|subs|lang))?|pt[\s._-]+br|dublado|legendado|dubbed|subbed|eng(?:lish)?\s+(?:sub|dub|audio))\b.*$/i;

const RELEASE_KNOWN_GROUP_SUFFIX_RE =
  /\s*-(?:rarbg|yts|yify|eztv|ettv|tgx|ntb|flux|sparks|dimension|killers|lol|deflate|cmrg|nogrp|psa|megusta|ion10|minx|kogi|fgt|evo|geckos|grym|vxt|amiable|cakes|peculate|syncopy|glhf|SuccessfulCrab|NTG)\b\s*$/i;

const RELEASE_BRACKET_TAG_RE =
  /\s*\[[^\]]{1,40}\]\s*/g;

const STAGED_YEAR_PAREN_RE = /\((19\d{2}|20\d{2}|2100)\)/;
const STAGED_YEAR_RELEASE_RE = /(?:^|[\s._(\-])(19\d{2}|20\d{2}|2100)(?=[\s._)\-]|$)/;

const STAGED_EPISODE_S_E_RE =
  /(?:^|[\s._\-–—:|(])s(?:eason)?[\s._-]*(\d{1,2})[\s._-]*e(?:p(?:isode)?)?[\s._-]*(\d{1,3})(?:\s*[-–—]\s*e?(\d{1,3}))?(?=$|[\s._\-–—:|)\]])/i;
const STAGED_EPISODE_T_E_RE =
  /(?:^|[\s._\-–—:|(])t(?:emp(?:orada)?)?[\s._-]*(\d{1,2})[\s._·-]*e(?:p(?:is[oó]dio)?)?[\s._-]*(\d{1,3})(?=$|[\s._\-–—:|)\]])/i;
const STAGED_EPISODE_X_RE =
  /(?:^|[\s._\-–—:|(])(\d{1,2})x(\d{1,3})(?=$|[\s._\-–—:|)\]])/i;
const STAGED_EPISODE_WORD_RE =
  /(?:[\s._\-–—:|(]+)(?:season|temporada|temp\.?)\s*(\d{1,2})[\s._\-–—:|,]+(?:episode|epis[oó]dio|ep\.?)\s*(\d{1,3})(?=$|[\s._\-–—:|)\]])/i;
const STAGED_STANDALONE_EP_RE =
  /(?:[\s\-–—:|]+)(?:episode|epis[oó]dio|ep\.?)\s*(\d{1,3})(?=$|[\s._\-–—:|)\]])/i;

function normalizeReleaseSeparators(raw: string): { text: string; hadNoise: boolean } {
  let text = String(raw || '').trim();
  if (!text) return { text: '', hadNoise: false };
  let hadNoise = false;

  const withoutBrackets = text.replace(RELEASE_BRACKET_TAG_RE, ' ');
  if (withoutBrackets !== text) {
    text = withoutBrackets;
    hadNoise = true;
  }

  // Convert dot/underscore-separated release filenames only when filename cues are present
  const dotCount = (text.match(/\./g) || []).length;
  const underscoreCount = (text.match(/_/g) || []).length;
  const hasTechOrEp =
    RELEASE_TECH_TOKEN_RE.test(text) ||
    STAGED_EPISODE_S_E_RE.test(text) ||
    STAGED_EPISODE_T_E_RE.test(text) ||
    STAGED_EPISODE_X_RE.test(text);
  const looksLikeDottedRelease =
    (dotCount >= 2 && !/\s/.test(text)) ||
    (dotCount >= 2 && hasTechOrEp) ||
    (underscoreCount >= 2 && hasTechOrEp);

  if (looksLikeDottedRelease) {
    // Keep common dotted acronyms/codes intact temporarily (e.g. H.264, H.265, 5.1, 7.1, 2.0)
    text = text
      .replace(/\b(h)\.(26[45])\b/gi, '$1__DOT__$2')
      .replace(/\b(\d)\.(\d)\b/g, '$1__DOT__$2')
      .replace(/[._]+/g, ' ')
      .replace(/__DOT__/g, '.');
    hadNoise = true;
  }

  text = text.replace(/\s+/g, ' ').trim();
  return { text, hadNoise };
}

function stripReleaseAndAudioNoise(raw: string): { text: string; hadNoise: boolean } {
  const sep = normalizeReleaseSeparators(raw);
  let text = sep.text;
  let hadNoise = sep.hadNoise;
  const hadTechMarker = RELEASE_TECH_TOKEN_RE.test(text);

  if (hadTechMarker) {
    const cut = text.replace(RELEASE_TRAILING_TECH_CUT_RE, '').trim();
    if (cut && cut !== text) {
      text = cut;
      hadNoise = true;
    }
  }

  const groupStripped = text.replace(RELEASE_KNOWN_GROUP_SUFFIX_RE, '').trim();
  if (groupStripped && groupStripped !== text) {
    text = groupStripped;
    hadNoise = true;
  }

  // Strip generic "-GROUP" suffix only when the string already looked like a release filename
  if (hadNoise && hadTechMarker) {
    const genericGroup = text.replace(/\s*-[A-Za-z0-9]{2,12}\s*$/, '').trim();
    if (genericGroup && genericGroup.length >= 2 && genericGroup !== text) {
      text = genericGroup;
    }
  }

  // Strip trailing standalone file audio/subtitle markers (never touching start of title)
  for (let i = 0; i < 3; i++) {
    const next = text
      .replace(
        /(?:\s+[-–—:,]?\s*|\s*\()(?:pt[\s._-]?br|dual(?:\s*audio)?|multi(?:\s*(?:audio|sub|subs|lang))?|dub(?:lado|bed)?|leg(?:endado)?|sub(?:bed|s)?|eng)(?:\))?\s*$/i,
        '',
      )
      .trim();
    if (!next || next === text) break;
    text = next;
    hadNoise = true;
  }

  text = text.replace(/[\s\-–—:,]+$/, '').trim();
  return { text: text || sep.text, hadNoise };
}

export interface ParsedStagedMediaTitle {
  raw: string;
  seriesTitle: string;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  year: number | null;
  isEpisodeLike: boolean;
  hadReleaseNoise: boolean;
  looseEpisodeShowTitle?: string | null;
  looseEpisodeTitle?: string | null;
  hasStrongLooseEpisodeSignal?: boolean;
}

export function stripMovieEditionNoise(rawTitle: string): string {
  const { text: preCleaned } = stripReleaseAndAudioNoise(rawTitle);
  let text = preCleaned.replace(/\s+/g, ' ').trim();
  // Strip trailing year e.g. "(2001)"
  text = text.replace(/\s*\(\d{4}\)\s*$/, '').trim();
  // Strip parenthetical / bracketed quality, edition and file audio/subtitle tags
  text = text
    .replace(MOVIE_EDITION_PAREN_RE, ' ')
    .replace(RELEASE_BRACKET_TAG_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Iteratively strip trailing edition/cut/codec/release suffixes
  for (let i = 0; i < 5; i++) {
    const next = text.replace(MOVIE_EDITION_SUFFIX_RE, '').trim();
    if (next === text) break;
    text = next;
  }
  // Remove trailing punctuation leftover after stripping
  text = text.replace(/[\s\-–—:,]+$/, '').trim();
  // Collapse franchise index "1:" before subtitle (e.g. "The Lord of the Rings 1: The Fellowship of the Ring")
  text = text.replace(/^(.{4,}?)\s+1\s*[:\-–—]\s+(.+)$/, '$1: $2').trim();
  return text;
}

/**
 * Staged title parser for TMDB search, classification, and matching ONLY.
 * Does NOT alter group.id generation in groupWatchEventsBySeries so manual links stay intact.
 * Cleans file/release noise (codecs, sources, groups, file audio/subtitle tags) while
 * preserving original-language title words and separating series name, SxxExx / Tx Ex,
 * episode title, and release year.
 */
export function parseStagedMediaTitle(rawTitle: string): ParsedStagedMediaTitle {
  const raw = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!raw) {
    return {
      raw: '',
      seriesTitle: '',
      season: null,
      episode: null,
      episodeTitle: null,
      year: null,
      isEpisodeLike: false,
      hadReleaseNoise: false,
    };
  }

  const releaseCleaned = stripReleaseAndAudioNoise(raw);
  let text = releaseCleaned.text;
  let hadReleaseNoise = releaseCleaned.hadNoise;

  // Strip trailing parenthetical edition/audio tags before scanning episode markers
  const parenCleaned = text.replace(MOVIE_EDITION_PAREN_RE, ' ').replace(/\s+/g, ' ').trim();
  if (parenCleaned !== text) {
    text = parenCleaned;
    hadReleaseNoise = true;
  }

  // Extract explicit trailing or parenthetical year first
  let year: number | null = null;
  const trailingYearMatch = text.match(/\((\d{4})\)\s*$/);
  if (trailingYearMatch) {
    const y = Number(trailingYearMatch[1]);
    if (y >= 1900 && y <= 2100) {
      year = y;
      text = text.slice(0, trailingYearMatch.index).trim();
    }
  } else {
    const anyParenYear = text.match(STAGED_YEAR_PAREN_RE);
    if (anyParenYear) {
      const y = Number(anyParenYear[1]);
      if (y >= 1900 && y <= 2100) {
        year = y;
      }
    }
  }

  // Detect S01E02 / T1 E2 / Season 1 Episode 2 / 1x02 / standalone Ep. 02
  const episodePatterns: Array<{
    re: RegExp;
    kind: 'season_ep' | 'ep_only';
  }> = [
    { re: STAGED_EPISODE_S_E_RE, kind: 'season_ep' },
    { re: STAGED_EPISODE_T_E_RE, kind: 'season_ep' },
    { re: STAGED_EPISODE_WORD_RE, kind: 'season_ep' },
    { re: STAGED_EPISODE_X_RE, kind: 'season_ep' },
    { re: STAGED_STANDALONE_EP_RE, kind: 'ep_only' },
  ];

  let season: number | null = null;
  let episode: number | null = null;
  let episodeTitle: string | null = null;
  let isEpisodeLike = false;
  let seriesPart = text;

  for (const pat of episodePatterns) {
    const m = text.match(pat.re);
    if (!m || m.index === undefined) continue;

    if (pat.kind === 'season_ep') {
      const sNum = Number(m[1]);
      const eNum = Number(m[2]);
      if (!Number.isInteger(sNum) || sNum < 0 || sNum > 60) continue;
      if (!Number.isInteger(eNum) || eNum < 1 || eNum > 999) continue;
      const before = text.slice(0, m.index).replace(/[\s\-–—:|.,(]+$/, '').trim();
      if (before.length < 2) continue;
      season = sNum;
      episode = eNum;
      isEpisodeLike = true;
      seriesPart = before;
      const after = text
        .slice(m.index + m[0].length)
        .replace(/^[\s\-–—:|.,)]+/, '')
        .trim();
      if (after) {
        const cleanEp = stripMovieEditionNoise(after);
        episodeTitle = cleanEp || null;
      }
      break;
    } else {
      const eNum = Number(m[1]);
      if (!Number.isInteger(eNum) || eNum < 1 || eNum > 2000) continue;
      const before = text.slice(0, m.index).replace(/[\s\-–—:|.,(]+$/, '').trim();
      if (before.length < 2) continue;
      season = 1;
      episode = eNum;
      isEpisodeLike = true;
      seriesPart = before;
      const after = text
        .slice(m.index + m[0].length)
        .replace(/^[\s\-–—:|.,)]+/, '')
        .trim();
      if (after) {
        const cleanEp = stripMovieEditionNoise(after);
        episodeTitle = cleanEp || null;
      }
      break;
    }
  }

  // If year appeared embedded before S01E01 (e.g. "Supernatural 2005 S01E01"), extract it cleanly
  if (isEpisodeLike && year === null) {
    const embeddedYear = seriesPart.match(/\s+(19\d{2}|20\d{2}|2100)\s*$/);
    if (embeddedYear) {
      const y = Number(embeddedYear[1]);
      if (y >= 1900 && y <= 2100) {
        year = y;
        seriesPart = seriesPart.slice(0, embeddedYear.index).trim();
      }
    }
  } else if (year === null && hadReleaseNoise) {
    const releaseYear = seriesPart.match(STAGED_YEAR_RELEASE_RE);
    if (releaseYear && releaseYear.index !== undefined) {
      const candidatePrefix = seriesPart.slice(0, releaseYear.index).trim();
      const y = Number(releaseYear[1]);
      if (candidatePrefix.length >= 2 && y >= 1900 && y <= 2100) {
        year = y;
        seriesPart = candidatePrefix;
      }
    }
  }

  // Final edition/noise cleanup on the extracted series/movie title
  const cleanedSeries = stripMovieEditionNoise(seriesPart);
  const finalSeries = (cleanedSeries || seriesPart || text).replace(/[\s\-–—:,]+$/, '').trim();

  // Non-destructively detect loose "<EpisodeTitle>-<ShowName>" streaming entries
  // without altering seriesTitle so hyphenated movie titles stay intact on primary search.
  let looseEpisodeShowTitle: string | null = null;
  let looseEpisodeTitle: string | null = null;
  let hasStrongLooseEpisodeSignal = false;
  if (!isEpisodeLike && /[-–—]/.test(finalSeries)) {
    const looseCandidates = extractLooseEpisodeDashCandidates(finalSeries);
    const preferred =
      looseCandidates.find((c) => c.isStrongSignal) ?? null;
    if (preferred) {
      looseEpisodeShowTitle = preferred.showTitle;
      looseEpisodeTitle = preferred.episodeTitle;
      hasStrongLooseEpisodeSignal = true;
    }
  }

  return {
    raw,
    seriesTitle: finalSeries,
    season,
    episode,
    episodeTitle,
    year,
    isEpisodeLike,
    hadReleaseNoise,
    ...(looseEpisodeShowTitle
      ? {
          looseEpisodeShowTitle,
          looseEpisodeTitle,
          hasStrongLooseEpisodeSignal,
        }
      : {}),
  };
}

export function canonicalizeMovieDedupKey(rawTitle: string): string {
  const cleaned = stripMovieEditionNoise(rawTitle)
    .replace(/['’‘`]/g, '')
    // "The Lord of the Rings 1: The Fellowship..." == "The Lord of the Rings: The Fellowship..."
    .replace(/^(.{4,}?)\s+[1-9]\s*:\s+/i, '$1: ');
  const norm = collapseNormalizedKey(normalizeSearchText(cleaned))
    .replace(/\bzero\b/g, '0')
    .replace(/^(?:the|a|an|o|os|as)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return norm;
}

const ORDINAL_SEASON_MAP: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
};

function parseOrdinalOrNumberSeason(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (lower in ORDINAL_SEASON_MAP) return ORDINAL_SEASON_MAP[lower];
  const numeric = lower.replace(/(?:st|nd|rd|th)$/, '');
  const n = Number(numeric);
  return Number.isInteger(n) && n >= 1 && n <= 60 ? n : null;
}

const RUNTIME_PRIME_COMPLETE_ORDINAL_SEASON_RE =
  /^(.{2,}?)\s*[-–—]\s*(.{2,}?)(?::\s*|\s+)(?:the\s+)?(?:complete\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|\d{1,2}(?:st|nd|rd|th)?)\s+season(?:\s*[-–—:]\s*(.+))?$/i;

const RUNTIME_SHOW_COMPLETE_ORDINAL_SEASON_RE =
  /^(.{2,}?)(?::\s*|\s+)(?:the\s+)?complete\s+(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|\d{1,2}(?:st|nd|rd|th)?)\s+season(?:\s*[-–—:]\s*(.+))?$/i;

const PRIME_HYPHEN_BAD_TAILS = new Set([
  'man', 'men', 'boy', 'boys', 'girl', 'girls', 'war', 'day', 'out', 'off', 'up', 'in',
  'chi', 'ass', 'fi', 'ray', 'dl', 'hd', '4k', 'br', 'pt', 'us', 'uk', 'tv', 'air',
  'part', 'vol', 'cut', 'edition', 'version',
]);

const PRIME_HYPHEN_BAD_PREFIXES = new Set([
  'spider', 'x', 'iron', 'ant', 'bat', 'super', 'kick', 'sci', 'blu', 'web', 'step',
  'ex', 'co', 're', 'pre', 'non', 'sub', 'anti', 'semi', 'self', 'shang', 'pac', 'bi',
]);

const LOOSE_EPISODE_EXTRA_BAD_PREFIXES = new Set([
  'all', 'off', 'scooby', 'half', 'well', 'long', 'short', 'full', 'high', 'low',
  'old', 'new', 'post', 'mid', 'pro', 'multi', 'star', 'zero', 'dead', 'two', 'three',
  'four', 'no', 'one', 'big', 'top', 'red', 'blue', 'black', 'white', 'first', 'last',
  'real', 'free', 'open', 'auto', 'self', 'co', 're', 'ex', 'pre', 'non', 'sub', 'anti',
  'pissed',
]);

export interface LooseEpisodeDashCandidate {
  episodeTitle: string;
  showTitle: string;
  isStrongSignal: boolean;
  tightHyphen: boolean;
}

/**
 * Extracts right-to-left "<EpisodeTitle>-<ShowName>" candidates for loose single
 * episodes (without changing group.id). Marks isStrongSignal only when the split
 * is clearly an episode suffix (e.g. tight hyphen with ":" on the show name,
 * parenthetical episode ref like "(Ruth 1:16)-Hunters", or long left episode title)
 * so real hyphenated movies ("Spider-Man", "X-Men", "All-Star Superman",
 * "Mission: Impossible - Dead Reckoning") keep their full title on primary search.
 */
function stripTrailingLoosePunctuation(text: string): string {
  return String(text || '')
    .replace(/[\s:,.;!?–—-]+$/, '')
    .replace(/\s*\(\d{4}\)\s*$/, '')
    .replace(/[\s:,.;!?–—-]+$/, '')
    .trim();
}

export interface LooseEpisodeColonCandidate {
  episodeTitle: string;
  showTitle: string;
  hasExplicitEpisodeSuffix: boolean;
  isInsideWrapper: boolean;
}

const COLON_EXPLICIT_EPISODE_SUFFIX_RE =
  /\b(?:s\d{1,2}\s*ep?\.?\s*\d{1,3}|temporada\s*\d{1,2}|season\s*\d{1,2}|ep\.?\s*\d{1,3}\s*[–-]\s*\d{1,3}|epis[oó]dio\s*\d{1,3}|episode\s*\d{1,3})\b/i;

const COLON_SPINOFF_OR_FRANCHISE_SUFFIX_RE =
  /^(?:a\s+s[eé]rie|the\s+series|next\s+passage|shippuden|brotherhood|nova\s+gera[cç][aã]o|o\s+filme|the\s+movie|part(?:e)?\s*\d|pt\.?\s*\d)\b/i;

/**
 * Extracts "<ShowName>: <EpisodeOrSeason>" candidates (and "Inside <ShowName>: S4 Ep1-6").
 * Used exclusively by display-layer consolidation when matching an existing non-movie catalog parent
 * (or explicit season/episode marker) without altering group.id.
 */
export function extractLooseEpisodeColonCandidates(rawTitle: string): LooseEpisodeColonCandidate[] {
  const clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean || !clean.includes(':')) return [];

  const results: LooseEpisodeColonCandidate[] = [];
  const seenKeys = new Set<string>();
  const pushCandidate = (
    showRaw: string,
    suffixRaw: string,
    hasExplicitEpisodeSuffix: boolean,
    isInsideWrapper: boolean,
  ) => {
    const showTitle = stripTrailingLoosePunctuation(showRaw);
    const episodeTitle = suffixRaw.trim();
    if (showTitle.length < 4 || episodeTitle.length < 2) return;
    if (isNonWorkNoiseTitle(showTitle)) return;
    if (!hasExplicitEpisodeSuffix && COLON_SPINOFF_OR_FRANCHISE_SUFFIX_RE.test(episodeTitle)) {
      return;
    }
    const dedupeKey = `${showTitle.toLowerCase()}::${episodeTitle.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    results.push({
      showTitle,
      episodeTitle,
      hasExplicitEpisodeSuffix,
      isInsideWrapper,
    });
  };

  for (let idx = clean.indexOf(':'); idx >= 0; idx = clean.indexOf(':', idx + 1)) {
    const prefix = clean.slice(0, idx).trim();
    const suffix = clean.slice(idx + 1).trim();
    if (prefix.length < 4 || suffix.length < 2) continue;
    const hasExplicitEpisodeSuffix = COLON_EXPLICIT_EPISODE_SUFFIX_RE.test(suffix);
    pushCandidate(prefix, suffix, hasExplicitEpisodeSuffix, false);
    if (hasExplicitEpisodeSuffix && /^inside\s+/i.test(prefix)) {
      const unwrapped = prefix.replace(/^inside\s+/i, '').trim();
      pushCandidate(unwrapped, suffix, true, true);
    }
  }
  return results;
}

export function extractLooseEpisodeDashCandidates(rawTitle: string): LooseEpisodeDashCandidate[] {
  const clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean || !/[-–—]/.test(clean)) return [];

  const hasMeaningfulColon = (text: string): boolean => {
    const idx = text.indexOf(':');
    if (idx < 2) return false;
    const before = text.slice(0, idx).trim();
    const after = text.slice(idx + 1).trim();
    return before.length >= 2 && after.length >= 2 && !/^\d+$/.test(after);
  };

  const results: LooseEpisodeDashCandidate[] = [];
  for (let idx = clean.length - 1; idx >= 0; idx--) {
    const ch = clean[idx];
    if (ch !== '-' && ch !== '–' && ch !== '—') continue;
    const prevCh = idx > 0 ? clean[idx - 1] : '';
    const nextCh = idx + 1 < clean.length ? clean[idx + 1] : '';
    const tightHyphen = prevCh !== ' ' && nextCh !== ' ';

    const left = clean.slice(0, idx).trim();
    const right = clean.slice(idx + 1).trim();
    if (left.length < 3 || right.length < 3) continue;

    // Ignore splits that land inside unclosed parentheses (e.g. "(Foo-Bar) Baz")
    const openParensLeft = (left.match(/\(/g) || []).length;
    const closeParensLeft = (left.match(/\)/g) || []).length;
    if (openParensLeft > closeParensLeft) continue;

    // Strip trailing punctuation (e.g. "Striptease For Two-The Fresh Prince of Bel-Air:") and trailing "(YYYY)"
    const showClean = stripTrailingLoosePunctuation(right);
    const leftLower = left.toLowerCase();
    const rightLower = showClean.toLowerCase();
    const leftLastWord = leftLower.split(/\s+/).pop() || '';
    if (
      PRIME_HYPHEN_BAD_PREFIXES.has(leftLower) ||
      LOOSE_EPISODE_EXTRA_BAD_PREFIXES.has(leftLower) ||
      PRIME_HYPHEN_BAD_TAILS.has(rightLower)
    ) {
      continue;
    }
    if (RUNTIME_SEQUEL_MOVIE_SUFFIX_RE.test(showClean)) continue;
    const isShortUppercaseAcronym = tightHyphen && /^[A-Z0-9]{3}$/.test(showClean);
    if (showClean.length < 4 && !isShortUppercaseAcronym) continue;
    if (PRIME_HYPHEN_BAD_TAILS.has(showClean.toLowerCase())) continue;
    if (/^\d+$/.test(showClean) || /^(?:the\s+movie|o\s+filme|part|parte|pt\.?)\b/i.test(showClean)) continue;

    const isParentheticalLeft = /^\([^()]{2,}\)$/.test(left);
    const leftHasColon = left.includes(':') && !isParentheticalLeft;
    // Movie franchise subtitles like "Mission: Impossible - Dead Reckoning" use spaced hyphens;
    // only allow leftHasColon when tightHyphen === true (e.g. "Armored Core: Asset Management-Secret Level").
    if (leftHasColon && !tightHyphen) continue;

    const rightHasColon = hasMeaningfulColon(showClean);
    const leftWords = left.split(/\s+/).filter(Boolean);
    const startsWithEllipsis = /^(?:…|\.{3}|["“])/.test(left);
    const rightStartsUpper = /^[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ0-9]/.test(showClean);
    const leftHasExplicitSeasonEp = /\b(?:season|temporada)\s*\d+\b|\bepisode\s*\d+\b|\bs\d{1,2}e\d{1,3}\b/i.test(left);

    // Avoid splitting inside hyphenated adjectives like "Pissed-Off Supes" or "All-Star Superman",
    // while still allowing multi-word episode titles ending in words like "Two" or "Blue" before a full
    // show title (e.g. "Striptease For Two-The Fresh Prince of Bel-Air:", "Tangled Up in Blue-The Originals").
    const rightWordCount = showClean.split(/\s+/).filter(Boolean).length;
    const rightStartsWithArticle = /^(?:the|a|an|o|os|as)\s+/i.test(showClean);
    const isLikelyCompoundAdjective =
      leftWords.length === 1 ||
      !rightStartsUpper ||
      (rightWordCount < 3 && !(rightWordCount >= 2 && rightStartsWithArticle));
    if (
      tightHyphen &&
      LOOSE_EPISODE_EXTRA_BAD_PREFIXES.has(leftLastWord) &&
      !rightHasColon &&
      !isParentheticalLeft &&
      isLikelyCompoundAdjective
    ) {
      continue;
    }
    // Avoid splitting compound words ending in lowercase hyphen continuation like "Off-screen"
    const rightFirstWord = showClean.split(/\s+/)[0] || '';
    if (tightHyphen && !rightHasColon && /^[a-z]/.test(rightFirstWord)) continue;

    const isStrongSignal = Boolean(
      rightStartsUpper &&
        !isNonWorkNoiseTitle(showClean) &&
        ((tightHyphen && rightHasColon && leftWords.length >= 2) ||
          (tightHyphen && isParentheticalLeft && (showClean.length >= 4 || isShortUppercaseAcronym)) ||
          (isShortUppercaseAcronym && leftWords.length >= 2 && /\([^()]{2,}\)/.test(left)) ||
          (tightHyphen && leftHasColon && leftHasExplicitSeasonEp) ||
          (tightHyphen &&
            !leftHasColon &&
            leftWords.length >= 3 &&
            (startsWithEllipsis || rightHasColon || showClean.split(/\s+/).length >= 2)) ||
          (tightHyphen && !leftHasColon && startsWithEllipsis && leftWords.length >= 2)),
    );

    results.push({
      episodeTitle: left,
      showTitle: showClean,
      isStrongSignal,
      tightHyphen,
    });
  }
  return results;
}

function extractPrimeDashSuffixCandidates(rawTitle: string): Array<{ episodeTitle: string; showTitle: string }> {
  const clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean || !/[-–—]/.test(clean)) return [];
  const results: Array<{ episodeTitle: string; showTitle: string }> = [];
  const dashRe = /[-–—]/g;
  let match: RegExpExecArray | null;
  while ((match = dashRe.exec(clean)) !== null) {
    const idx = match.index;
    const left = clean.slice(0, idx).trim();
    const right = clean.slice(idx + 1).trim();
    if (left.length < 3 || right.length < 4) continue;
    // Reject obvious compound-word hyphens (e.g. "Spider-Man", "X-Men", "Kick-Ass")
    const leftLower = left.toLowerCase();
    const rightLower = right.toLowerCase();
    if (PRIME_HYPHEN_BAD_PREFIXES.has(leftLower) || PRIME_HYPHEN_BAD_TAILS.has(rightLower)) {
      continue;
    }
    if (RUNTIME_SEQUEL_MOVIE_SUFFIX_RE.test(right)) continue;
    // Strip trailing "(2020)" or edition tags only for validation; keep clean show title
    const showClean = right.replace(/\s*\(\d{4}\)\s*$/, '').trim();
    if (showClean.length < 4 || PRIME_HYPHEN_BAD_TAILS.has(showClean.toLowerCase())) continue;
    results.push({ episodeTitle: left, showTitle: showClean });
  }
  return results;
}

const RUNTIME_SHOW_DASH_SEASON_RE =
  /^(.{2,}?)\s*[-–—]+\s*(?:season|temporada|temp\.?)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const RUNTIME_PRIME_SPACED_EPISODE_SEASON_RE =
  /^(.+?)\s+[-–—]\s+(.+?)\s+(?:season|temporada)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const RUNTIME_PRIME_EPISODE_SEASON_RE =
  /^(.+?)\s*[-–—]\s*([^-–—:]+?)\s+(?:season|temporada)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const RUNTIME_SHOW_SEASON_RE =
  /^(.{2,}?)\s+(?:season|temporada)\s*(\d{1,2})(?:\s*[-–—:]\s*(.+))?$/i;

const RUNTIME_PREVIEW_EP_SHOW_RE =
  /^(?:preview|trailer|teaser|recap|promo|sneak\s+peek|bonus|clip)\s+(?:of\s+)?(?:ep(?:isode|is[oó]dio|\.)?\s*(\d{1,3})\s*)?[-–—:]\s*(.{2,})$/i;

const RUNTIME_EP_DASH_SHOW_RE =
  /^(?:ep(?:isode|is[oó]dio|\.)?)\s*(\d{1,3})\s*[-–—:]\s*(.{2,})$/i;

function parsePrimeOrSeasonTitle(rawSeries: string): {
  seriesTitle: string;
  season: number;
  episode?: number | null;
  episodeTitle: string;
} | null {
  const raw = String(rawSeries || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;

  const previewEp = raw.match(RUNTIME_PREVIEW_EP_SHOW_RE);
  if (previewEp) {
    const epNum = previewEp[1] ? Number(previewEp[1]) : null;
    const showPart = previewEp[2].trim();
    if (showPart.length >= 2) {
      return {
        seriesTitle: showPart,
        season: 1,
        episode: epNum && Number.isInteger(epNum) ? epNum : null,
        episodeTitle: raw,
      };
    }
  }

  const epDash = raw.match(RUNTIME_EP_DASH_SHOW_RE);
  if (epDash) {
    const epNum = Number(epDash[1]);
    const showPart = epDash[2].trim();
    if (showPart.length >= 2 && Number.isInteger(epNum) && epNum >= 1 && epNum <= 2000) {
      return {
        seriesTitle: showPart,
        season: 1,
        episode: epNum,
        episodeTitle: `Episódio ${epNum}`,
      };
    }
  }

  // Handle Prime Video "<Episode>-<Show>: The Complete Second Season" (and hyphenated shows like "The Fresh Prince of Bel-Air")
  const completeOrdEp = raw.match(RUNTIME_PRIME_COMPLETE_ORDINAL_SEASON_RE);
  if (completeOrdEp) {
    const epPart = completeOrdEp[1].trim();
    const showPart = completeOrdEp[2].trim();
    const seasonNum = parseOrdinalOrNumberSeason(completeOrdEp[3]);
    if (showPart.length >= 2 && epPart.length >= 2 && seasonNum !== null) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episodeTitle: (completeOrdEp[4] || epPart).trim(),
      };
    }
  }

  const showCompleteOrd = raw.match(RUNTIME_SHOW_COMPLETE_ORDINAL_SEASON_RE);
  if (showCompleteOrd) {
    const showPart = showCompleteOrd[1].trim();
    const seasonNum = parseOrdinalOrNumberSeason(showCompleteOrd[2]);
    if (showPart.length >= 2 && seasonNum !== null) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episodeTitle: (showCompleteOrd[3] || 'Episódio').trim(),
      };
    }
  }

  const directDashSeason = raw.match(RUNTIME_SHOW_DASH_SEASON_RE);
  if (directDashSeason) {
    const showPart = directDashSeason[1].trim();
    const seasonNum = Number(directDashSeason[2]);
    if (showPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episodeTitle: (directDashSeason[3] || 'Episódio').trim(),
      };
    }
  }

  const spacedPv = raw.match(RUNTIME_PRIME_SPACED_EPISODE_SEASON_RE);
  if (spacedPv) {
    const epPart = spacedPv[1].trim();
    const showPart = spacedPv[2].trim();
    const seasonNum = Number(spacedPv[3]);
    if (showPart.length >= 2 && epPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      const isReverse = /^(?:complete|full|all)/i.test(showPart);
      return {
        seriesTitle: isReverse ? epPart : showPart,
        season: seasonNum,
        episodeTitle: (spacedPv[4] || (isReverse ? 'Episódio' : epPart)).trim(),
      };
    }
  }

  const pvEp = raw.match(RUNTIME_PRIME_EPISODE_SEASON_RE);
  if (pvEp) {
    const epPart = pvEp[1].trim();
    const showPart = pvEp[2].trim();
    const seasonNum = Number(pvEp[3]);
    if (showPart.length >= 2 && epPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      const isReverse = /^(?:complete|full|all)/i.test(showPart);
      return {
        seriesTitle: isReverse ? epPart : showPart,
        season: seasonNum,
        episodeTitle: (pvEp[4] || (isReverse ? 'Episódio' : epPart)).trim(),
      };
    }
  }

  const plainSeason = raw.match(RUNTIME_SHOW_SEASON_RE);
  if (plainSeason) {
    const showPart = plainSeason[1].trim();
    const seasonNum = Number(plainSeason[2]);
    if (showPart.length >= 2 && Number.isInteger(seasonNum) && seasonNum >= 1 && seasonNum <= 60) {
      return {
        seriesTitle: showPart,
        season: seasonNum,
        episodeTitle: (plainSeason[3] || 'Episódio').trim(),
      };
    }
  }

  return null;
}

const ROMAJI_FOLD_RE = /ou|oo|uu/g;
const LATIN_ONLY_FOR_ROMAJI_RE = /^[a-z0-9\s]+$/;

/**
 * Normalização fonética leve de romaji EXCLUSIVAMENTE para chaves internas de
 * comparação/deduplicação de animes (`ou`->`o`, `oo`->`o`, `uu`->`u`).
 * Exige chave >= 6 chars e >= 2 tokens (ou >= 10 chars) para evitar colisões em
 * palavras ocidentais curtas (ex.: "you"/"yu", "soul"/"sol", "door"/"dor").
 * Nunca altera títulos exibidos (`resolveMediaTitle`), `pickBestEnglishSynonym` nem `group.id`.
 */
export function foldRomajiSpellingKey(raw: string): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length < 6) return clean;
  if (!LATIN_ONLY_FOR_ROMAJI_RE.test(clean)) return clean;
  const tokens = clean.split(' ');
  if (tokens.length < 2 && clean.length < 10) return clean;
  return clean.replace(ROMAJI_FOLD_RE, (m) => (m === 'uu' ? 'u' : 'o'));
}

function normalizeCrossPlatformTitleKey(title: string): string {
  const base = collapseTitleKey(title)
    .replace(/\bzero\b/g, '0')
    .replace(/\s+/g, ' ')
    .trim();
  return foldRomajiSpellingKey(base);
}

function providerPriorityRank(provider?: string | null): number {
  const p = (provider || 'crunchyroll').trim().toLowerCase();
  if (p === 'crunchyroll') return 0;
  if (p === 'jellyfin') return 1;
  if (p === 'plex') return 2;
  if (p === 'netflix') return 3;
  if (p === 'primevideo') return 4;
  if (p === 'disneyplus') return 5;
  if (p === 'max') return 6;
  if (p === 'letterboxd') return 7;
  return 9;
}

export function groupWatchEventsBySeries(events: WatchEvent[]): AnimeSeriesGroup[] {
  // Pass 1: Normalize already-imported compound streaming titles (e.g. legacy Netflix/Prime rows in DB:
  // "Dungeon Meshi: Episódio 1: ...", "Mushi-Shi: Mushi-Shi: Next Passage: ...",
  // "Cyberpunk: Mercenários: <ep>", "ONE PIECE: A Série: Temporada 1: <ep>",
  // "The Fellowship of the Baby-My Wife and Kids Season 5")
  const parsedByIdx = events.map((r) => {
    const provider = (r.provider || 'crunchyroll').trim().toLowerCase();
    if (!STREAMING_DEDUP_PROVIDERS.has(provider) || !r.series) {
      return null;
    }
    const pvSeason = parsePrimeOrSeasonTitle(r.series);
    if (pvSeason) {
      return {
        provider,
        parsed: {
          seriesTitle: pvSeason.seriesTitle,
          season: pvSeason.season,
          episode: pvSeason.episode ?? null,
          episodeTitle: pvSeason.episodeTitle,
          explicitSeries: true,
          prefixCandidate: null,
        },
      };
    }
    const parsed = r.series.includes(': ')
      ? parseStreamingCompoundShow(r.series)
      : {
          seriesTitle: r.series.trim(),
          season: null,
          episode: null,
          episodeTitle: null,
          explicitSeries: false,
          prefixCandidate: null,
        };
    const hasEditionNoise = stripMovieEditionNoise(r.series) !== r.series.trim();
    const primeDashCandidates =
      provider === 'primevideo' && !parsed.explicitSeries && !hasEditionNoise
        ? extractPrimeDashSuffixCandidates(r.series)
        : [];
    if (
      !parsed.explicitSeries &&
      parsed.prefixCandidate &&
      (hasEditionNoise || isKnownFranchiseMoviePrefix(parsed.prefixCandidate))
    ) {
      return {
        provider,
        parsed: { ...parsed, prefixCandidate: null },
        primeDashCandidates,
      };
    }
    return { provider, parsed, primeDashCandidates };
  });

  // Count repeated prefix candidates per streaming provider (require >= 2 distinct full titles)
  const prefixVariants = new Map<string, Set<string>>();
  // Count repeated Prime Video "<EpisodeName>-<ShowName>" suffix candidates (require >= 2 distinct full titles)
  const primeSuffixVariants = new Map<string, Set<string>>();
  for (let i = 0; i < events.length; i++) {
    const info = parsedByIdx[i];
    if (!info || info.parsed.explicitSeries) continue;
    if (info.parsed.prefixCandidate) {
      const pKey = `${info.provider}::${info.parsed.prefixCandidate.toLowerCase()}`;
      const set = prefixVariants.get(pKey) || new Set<string>();
      set.add(info.parsed.seriesTitle.toLowerCase());
      prefixVariants.set(pKey, set);
    }
    if (info.provider === 'primevideo' && info.primeDashCandidates?.length) {
      const fullKey = info.parsed.seriesTitle.toLowerCase();
      for (const cand of info.primeDashCandidates) {
        const sKey = cand.showTitle.toLowerCase();
        const set = primeSuffixVariants.get(sKey) || new Set<string>();
        set.add(fullKey);
        primeSuffixVariants.set(sKey, set);
      }
    }
  }

  // Group normalized events by series_id (or canonicalized streaming show key)
  const initialMap = new Map<string, AnimeSeriesGroup>();
  for (let i = 0; i < events.length; i++) {
    const raw = events[i];
    const info = parsedByIdx[i];
    let r = raw;
    let key = raw.series_id || `sem-id-${raw.id}`;

    if (info) {
      const { provider, parsed } = info;
      // Check repeated Prime Video "<EpisodeName>-<ShowName>" promotion (prefer longest repeated show name)
      const matchedPrimeDash =
        !parsed.explicitSeries && provider === 'primevideo' && info.primeDashCandidates?.length
          ? info.primeDashCandidates
              .filter((c) => (primeSuffixVariants.get(c.showTitle.toLowerCase())?.size ?? 0) >= 2)
              .sort((a, b) => b.showTitle.length - a.showTitle.length)[0]
          : undefined;

      if (parsed.explicitSeries) {
        const slug = normalizeCrossPlatformTitleKey(parsed.seriesTitle).replace(/[^a-z0-9]+/g, '-');
        const isLiveAction = NON_ANIME_LIVE_ACTION_RE.test(parsed.seriesTitle);
        key = `${provider}:series:${slug}`;
        r = {
          ...raw,
          series_id: raw.series_id || key,
          series: parsed.seriesTitle,
          season: raw.season ?? parsed.season,
          episode: raw.episode ?? parsed.episode,
          title:
            !raw.title || raw.title === 'Filme'
              ? parsed.episodeTitle || raw.title
              : raw.title,
          media_kind: isLiveAction ? 'series' : raw.media_kind === 'movie' ? 'series' : raw.media_kind,
        };
      } else if (matchedPrimeDash) {
        const slug = normalizeCrossPlatformTitleKey(matchedPrimeDash.showTitle).replace(/[^a-z0-9]+/g, '-');
        key = `${provider}:series:${slug}`;
        r = {
          ...raw,
          series_id: raw.series_id || key,
          series: matchedPrimeDash.showTitle,
          season: raw.season ?? 1,
          title:
            !raw.title || raw.title === 'Filme'
              ? matchedPrimeDash.episodeTitle || 'Episódio'
              : raw.title,
          media_kind: raw.media_kind === 'movie' ? 'series' : raw.media_kind,
        };
      } else if (parsed.prefixCandidate) {
        const pKey = `${provider}::${parsed.prefixCandidate.toLowerCase()}`;
        const variants = prefixVariants.get(pKey);
        if (variants && variants.size >= 2) {
          const slug = normalizeCrossPlatformTitleKey(parsed.prefixCandidate).replace(/[^a-z0-9]+/g, '-');
          const suffix = parsed.seriesTitle
            .slice(parsed.prefixCandidate.length)
            .replace(/^:\s*/, '')
            .trim();
          key = `${provider}:series:${slug}`;
          r = {
            ...raw,
            series_id: raw.series_id || key,
            series: parsed.prefixCandidate,
            season: raw.season ?? 1,
            title: !raw.title || raw.title === 'Filme' ? suffix || 'Episódio' : raw.title,
            media_kind: raw.media_kind === 'movie' ? 'series' : raw.media_kind,
          };
        } else if (parsed.seriesTitle !== raw.series) {
          r = { ...raw, series: parsed.seriesTitle };
        }
      } else if (parsed.seriesTitle !== raw.series) {
        r = { ...raw, series: parsed.seriesTitle };
      }
    }

    let group = initialMap.get(key);
    if (!group) {
      group = {
        id: key,
        title: r.series || 'Título não identificado',
        rows: [],
        completeCount: 0,
        uniqueEpisodeCount: 0,
        years: new Set<string>(),
        latestDate: '',
      };
      initialMap.set(key, group);
    } else if (isUnidentifiedWatchTitle(group.title) && r.series && !isUnidentifiedWatchTitle(r.series)) {
      group.title = r.series;
    }
    group.rows.push(r);
    if (r.completed) group.completeCount++;
    if (r.date) {
      group.years.add(r.date.slice(0, 4));
      group.latestDate = pickLaterIsoDate(group.latestDate, r.date);
    }
  }

  // Pass 2: Merge groups that share the EXACT same canonical title across DIFFERENT platforms
  // (e.g. "One Piece" on Crunchyroll + Netflix, "Gintama" on Crunchyroll + Jellyfin).
  // Never merges two distinct series_ids from the same provider (e.g. keeps Crunchyroll's
  // "Berserk" and "Berserk: The Golden Age Arc" or "JUJUTSU KAISEN" and "JUJUTSU KAISEN ZERO" separate).
  const rawGroups = [...initialMap.values()];
  const mergedByTitle = new Map<string, AnimeSeriesGroup[]>();

  const getCrossPlatformBucketKey = (g: AnimeSeriesGroup): string | null => {
    if (isUnidentifiedWatchTitle(g.title)) return null;
    const isMovie = isMovieWatchGroup(g);
    const normKey = isMovie
      ? canonicalizeMovieDedupKey(g.title)
      : normalizeCrossPlatformTitleKey(g.title);
    if (!normKey) return null;
    if (normKey.length >= 3) {
      return `${isMovie ? 'movie' : 'series'}::${normKey}`;
    }
    // Support ultra-short movie titles like "X (2022)", "Up (2009)", "It (2017)", "Us (2019)"
    // strictly requiring a matching 4-digit year so distinct releases never collapse together.
    if (isMovie && normKey.length >= 1) {
      const yearFromRow = g.rows.find(
        (r) => typeof r.production_year === 'number' && r.production_year >= 1888 && r.production_year <= 2100,
      )?.production_year;
      const yearFromTitleMatch = g.title.match(/\((\d{4})\)\s*$/);
      const yearFromTitle = yearFromTitleMatch ? Number(yearFromTitleMatch[1]) : null;
      const y =
        yearFromRow ??
        (yearFromTitle && yearFromTitle >= 1888 && yearFromTitle <= 2100 ? yearFromTitle : null);
      if (y) return `movie-y::${normKey}::${y}`;
    }
    return null;
  };

  for (const g of rawGroups) {
    const bucketKey = getCrossPlatformBucketKey(g);
    if (!bucketKey) continue;
    const list = mergedByTitle.get(bucketKey) || [];
    list.push(g);
    mergedByTitle.set(bucketKey, list);
  }

  const consumedIds = new Set<string>();
  const finalGroups: AnimeSeriesGroup[] = [];

  for (const g of rawGroups) {
    if (consumedIds.has(g.id)) continue;
    const isMovie = isMovieWatchGroup(g);
    const bucketKey = getCrossPlatformBucketKey(g);
    const peers = bucketKey ? mergedByTitle.get(bucketKey) || [] : [];

    if (peers.length <= 1) {
      consumedIds.add(g.id);
      g.uniqueEpisodeCount = countUniqueCompletedEpisodes(g.rows, {
        excludeMoviesAndSpecials: true,
        groupTitle: g.title,
      }).count;
      finalGroups.push(g);
      continue;
    }

    // Collect peers that do NOT overlap on the same provider (for series, keep distinct same-provider titles apart;
    // for movies, also merge exact-title duplicate editions like "Extended Edition" on the same streaming service).
    const sortedPeers = [...peers].sort((a, b) => {
      const pa = Math.min(...a.rows.map((r) => providerPriorityRank(r.provider)));
      const pb = Math.min(...b.rows.map((r) => providerPriorityRank(r.provider)));
      if (pa !== pb) return pa - pb;
      return b.rows.length - a.rows.length;
    });

    const primary = sortedPeers[0];
    if (consumedIds.has(primary.id)) continue;

    const usedProviders = new Set(primary.rows.map((r) => (r.provider || 'crunchyroll').trim().toLowerCase()));
    const combinedRows = [...primary.rows];
    const combinedYears = new Set<string>(primary.years);
    let latestDate = primary.latestDate;
    let completeCount = primary.completeCount;
    let title = primary.title;
    consumedIds.add(primary.id);

    for (let j = 1; j < sortedPeers.length; j++) {
      const peer = sortedPeers[j];
      if (consumedIds.has(peer.id)) continue;
      const peerProviders = new Set(peer.rows.map((r) => (r.provider || 'crunchyroll').trim().toLowerCase()));
      const overlapsProvider = [...peerProviders].some((p) => usedProviders.has(p));
      if (overlapsProvider && !isMovie) continue;
      // Avoid collapsing distinct Crunchyroll/anime entries even if classified as movie
      if (
        overlapsProvider &&
        isMovie &&
        [...peerProviders].some((p) => p === 'crunchyroll' || p === 'jellyfin' || p === 'plex')
      ) {
        continue;
      }

      // Guard against merging distinct movie/remake editions with far-apart production years
      const pYears = primary.rows.map((r) => r.production_year).filter((y): y is number => typeof y === 'number' && y > 1900);
      const oYears = peer.rows.map((r) => r.production_year).filter((y): y is number => typeof y === 'number' && y > 1900);
      if (pYears.length && oYears.length) {
        const minDiff = Math.min(...pYears.flatMap((py) => oYears.map((oy) => Math.abs(py - oy))));
        if (minDiff > 2 && isMovie) continue;
      }

      consumedIds.add(peer.id);
      for (const p of peerProviders) usedProviders.add(p);
      combinedRows.push(...peer.rows);
      for (const y of peer.years) combinedYears.add(y);
      if (peer.latestDate > latestDate) latestDate = peer.latestDate;
      completeCount += peer.completeCount;
      if (isUnidentifiedWatchTitle(title) && !isUnidentifiedWatchTitle(peer.title)) {
        title = peer.title;
      }
    }

    finalGroups.push({
      id: primary.id,
      title,
      rows: combinedRows,
      completeCount,
      uniqueEpisodeCount: countUniqueCompletedEpisodes(combinedRows, {
        excludeMoviesAndSpecials: true,
        groupTitle: title,
      }).count,
      years: combinedYears,
      latestDate,
    });
  }

  return finalGroups;
}

export function computeWatchStatus(r: WatchEvent): {
  complete: boolean;
  pct: number | null;
  label: string | null;
} {
  if (r.completed) {
    return { complete: true, pct: 100, label: 'Assistido' };
  }
  const duration = Number(r.duration_ms) / 1000;
  const head = Number(r.playhead);
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    r.duration_ms == null ||
    !Number.isFinite(head) ||
    r.playhead == null
  ) {
    return { complete: false, pct: null, label: null };
  }
  const pct = Math.max(0, Math.min(100, (head / duration) * 100));
  const remaining = Math.max(0, Math.ceil((duration - Math.max(0, head)) / 60));
  return {
    complete: false,
    pct,
    label: remaining > 0 ? `${remaining} min restantes` : 'Quase concluído',
  };
}

export function currentAnimeSeason(): { year: number; season: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL'; label: string } {
  const now = new Date();
  const m = now.getMonth() + 1;
  const year = now.getFullYear();
  if (m <= 3) return { year, season: 'WINTER', label: 'Inverno' };
  if (m <= 6) return { year, season: 'SPRING', label: 'Primavera' };
  if (m <= 9) return { year, season: 'SUMMER', label: 'Verão' };
  return { year, season: 'FALL', label: 'Outono' };
}

export const ANIME_COVER_CACHE_KEY = 'atlasAnimeCoversV21';
export const ANIME_MATCHER_VERSION = 4;

const DISTINCT_EDITION_QUALIFIER_RE =
  /\b(?:0|zero|movie|film|filme|memorial edition|golden age|next passage|live[\s-]?action|a serie|legends|stories|origins|chronicles|gaiden|side story|another story|brotherhood|shippuden|thousand[\s-]?year blood war|sennen kessen[\s-]?hen|the conflict|the separation|the calamity|guerra sangrenta|ova|special|especial|recap|season\s*[2-9]|[2-9](?:nd|rd|th)\s+season|part\s*[2-9]|ii|iii|iv|v)\b/i;

function normalizeZeroTokens(norm: string): string {
  return norm.replace(/\bzero\b/g, '0').replace(/\s+/g, ' ').trim();
}

function isSafeAnimePrefixFallback(baseKey: string, longerKey: string): boolean {
  if (!baseKey || !longerKey) return false;
  if (NON_ANIME_LIVE_ACTION_RE.test(longerKey) || NON_ANIME_LIVE_ACTION_RE.test(baseKey)) {
    return false;
  }
  if (!longerKey.startsWith(`${baseKey} `)) return false;
  const remainder = longerKey.slice(baseKey.length).trim();
  if (!remainder) return true;
  // Never collapse distinct movie/edition/spin-off titles (e.g. "JUJUTSU KAISEN 0",
  // "Berserk: The Golden Age Arc - Memorial Edition", "Mushi-Shi: Next Passage",
  // "Monster Hunter: Legends of the Guild") onto the base series!
  if (DISTINCT_EDITION_QUALIFIER_RE.test(remainder)) return false;
  // Single-word titles (like "Monster", "Berserk", "Hunter") must never greedily match
  // multi-word unrelated titles (like "Monster Hunter Legends of the Guild").
  const baseWords = baseKey.split(/\s+/).filter(Boolean).length;
  const remWords = remainder.split(/\s+/).filter(Boolean).length;
  if (baseWords === 1 && remWords >= 2) return false;
  if (baseWords === 1 && baseKey.length < 10) return false;
  return true;
}

const SHORT_SPINOFF_MATCH_RE =
  /\b(?:shorts?|mini[\s-]?anime|chibi|petit|puchi|theater|theatre|gekijou|recap)\b/i;

function isShortOrMiniTitle(norm: string): boolean {
  return SHORT_SPINOFF_MATCH_RE.test(norm);
}

const ANIME_EXTRA_GROUP_RE =
  /\b(?:curtas?|web[\s-]?shorts?|bonus|trailer|teaser|preview|promo|featurette|omake|chibi|petit|puchi|mini[\s-]?anime|shorts?|theater|theatre|gekijou|recap)\b/i;

export function isAnimeShortOrExtraGroup(
  group: Pick<AnimeSeriesGroup, 'id' | 'title' | 'uniqueEpisodeCount'>,
  cached?: AnimeCoverCacheItem | null,
  metadata?: AnimeSeriesMetadata | null,
): boolean {
  // Never hide works explicitly linked by the user
  if (metadata?.anilistId || metadata?.tmdbId) return false;
  const candidateTitle = metadata?.customTitle?.trim() || group.title || '';
  if (isUnidentifiedWatchTitle(candidateTitle) || isNonWorkNoiseTitle(candidateTitle)) {
    return true;
  }
  const norm = normalizeZeroTokens(collapseTitleKey(candidateTitle));
  const hasCover = Boolean(cached && !cached.unmatched && cached.url && isSafeHttpUrl(cached.url));
  const hasTotal = Boolean(
    cached && !cached.unmatched && ((cached.seriesEpisodes ?? 0) > 0 || (cached.episodes ?? 0) > 0),
  );
  // Explicit TV_SHORT format with neither cover nor total episodes belongs in shorts/extras
  if (cached && !cached.unmatched && cached.format === 'TV_SHORT' && !hasCover && !hasTotal) {
    return true;
  }
  if (!norm) return false;
  // Unmatched or coverless/total-less short/mini-anime/extra spinoff
  if (isShortOrMiniTitle(norm) && (!hasCover || !hasTotal)) {
    return true;
  }
  if (
    ANIME_EXTRA_GROUP_RE.test(norm) &&
    !hasCover &&
    !hasTotal &&
    (group.uniqueEpisodeCount ?? 0) <= 2
  ) {
    return true;
  }
  return false;
}

export function isCompatibleCachedAnimeMatch(
  groupTitle: string,
  cachedTitle?: string | null,
  aliases: Record<string, string> = {},
  matchedMedia?: Partial<AniListMedia> | null,
): boolean {
  if (!groupTitle || (!cachedTitle && !matchedMedia)) return true;
  if (NON_ANIME_LIVE_ACTION_RE.test(groupTitle)) return false;
  const gNorm = normalizeZeroTokens(collapseTitleKey(groupTitle));
  if (!gNorm) return true;
  const gAlias = aliases[gNorm] || aliases[groupTitle];
  const gAliasNorm = gAlias ? normalizeZeroTokens(collapseTitleKey(gAlias)) : '';
  const gFolded = foldRomajiSpellingKey(gNorm);
  const gIsShort = isShortOrMiniTitle(gNorm);

  const targets: string[] = [];
  if (cachedTitle) targets.push(cachedTitle);
  if (matchedMedia) {
    if (matchedMedia.id != null && aliases[String(matchedMedia.id)]) {
      targets.push(aliases[String(matchedMedia.id)]);
    }
    if (matchedMedia.title?.english) targets.push(matchedMedia.title.english);
    if (matchedMedia.title?.romaji) targets.push(matchedMedia.title.romaji);
    if (matchedMedia.title?.native) targets.push(matchedMedia.title.native);
    if (Array.isArray(matchedMedia.synonyms)) {
      for (const s of matchedMedia.synonyms) {
        if (s) targets.push(s);
      }
    }
  }
  if (!targets.length) return true;

  for (const rawTarget of targets) {
    const cNorm = normalizeZeroTokens(collapseTitleKey(rawTarget));
    if (!cNorm) continue;
    if (gAliasNorm && gAliasNorm === cNorm) return true;
    const cFolded = foldRomajiSpellingKey(cNorm);
    const cIsShort = isShortOrMiniTitle(cNorm);
    if (gIsShort !== cIsShort) continue;
    if (gNorm === cNorm || (gFolded && cFolded && gFolded === cFolded)) return true;
    if (gNorm.startsWith(`${cNorm} `) && isSafeAnimePrefixFallback(cNorm, gNorm)) return true;
    if (cNorm.startsWith(`${gNorm} `) && isSafeAnimePrefixFallback(gNorm, cNorm)) return true;
    if (gFolded && cFolded) {
      if (gFolded.startsWith(`${cFolded} `) && isSafeAnimePrefixFallback(cFolded, gFolded)) return true;
      if (cFolded.startsWith(`${gFolded} `) && isSafeAnimePrefixFallback(gFolded, cFolded)) return true;
    }
    // Only allow bilingual subtitle fallback when both titles share the exact same pre-colon franchise prefix
    // (e.g. "Cyberpunk: Mercenários" -> "Cyberpunk: Edgerunners"), never generic first-word or suffix collisions
    // (e.g. "Choco Gekijou" must never match "Choco Gekijouuma" or "Choco Bar").
    const gColonIdx = groupTitle.indexOf(':');
    const cColonIdx = rawTarget.indexOf(':');
    if (gColonIdx >= 4 && cColonIdx >= 4) {
      const gPrefix = normalizeZeroTokens(collapseTitleKey(groupTitle.slice(0, gColonIdx)));
      const cPrefix = normalizeZeroTokens(collapseTitleKey(rawTarget.slice(0, cColonIdx)));
      if (gPrefix && cPrefix && (gPrefix === cPrefix || foldRomajiSpellingKey(gPrefix) === foldRomajiSpellingKey(cPrefix))) {
        if (DISTINCT_EDITION_QUALIFIER_RE.test(gNorm) !== DISTINCT_EDITION_QUALIFIER_RE.test(cNorm)) {
          continue;
        }
        return true;
      }
    }
  }
  return false;
}

export function readAnimeCoverCache(): Record<string, AnimeCoverCacheItem> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(ANIME_COVER_CACHE_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, AnimeCoverCacheItem> = {};
    for (const [k, v] of Object.entries(raw as Record<string, AnimeCoverCacheItem>)) {
      if (!v || typeof v !== 'object') continue;
      // Invalidate stale unmatched placeholders from older strict matcher
      if (v.unmatched && (v.matcherVersion ?? 1) < ANIME_MATCHER_VERSION) continue;
      out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeAnimeCoverCache(cache: Record<string, AnimeCoverCacheItem>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(ANIME_COVER_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function mergeAnimeCoverItems(
  primary: AnimeCoverCacheItem,
  fallback: AnimeCoverCacheItem,
): AnimeCoverCacheItem {
  const sameId =
    !primary.id || !fallback.id || primary.id === fallback.id;
  const keep = sameId ? fallback : undefined;
  return {
    ...keep,
    ...primary,
    id: primary.id ?? keep?.id,
    url: primary.url ?? keep?.url ?? null,
    bannerImage: primary.bannerImage ?? keep?.bannerImage,
    title: primary.title || keep?.title,
    averageScore: primary.averageScore ?? keep?.averageScore ?? null,
    genres:
      Array.isArray(primary.genres) && primary.genres.length > 0
        ? primary.genres
        : keep?.genres,
    studios:
      Array.isArray(primary.studios) && primary.studios.length > 0
        ? primary.studios
        : keep?.studios,
    format: primary.format ?? keep?.format,
    seasonYear: primary.seasonYear ?? keep?.seasonYear,
    status: primary.status ?? keep?.status,
    episodes:
      primary.episodes != null && primary.episodes > 0
        ? primary.episodes
        : keep?.episodes ?? primary.episodes,
    nextAiringEpisode: primary.nextAiringEpisode ?? keep?.nextAiringEpisode,
    seriesEpisodes:
      primary.seriesEpisodes != null && primary.seriesEpisodes > 0
        ? primary.seriesEpisodes
        : keep?.seriesEpisodes ?? primary.seriesEpisodes,
    popularity: primary.popularity ?? keep?.popularity,
    siteUrl: primary.siteUrl ?? keep?.siteUrl,
    matcherVersion: Math.max(primary.matcherVersion ?? 1, fallback.matcherVersion ?? 1),
  };
}

export function mergeAnimeCoverCaches(
  local: Record<string, AnimeCoverCacheItem>,
  remote: Record<string, AnimeCoverCacheItem>,
  options?: { preferPatch?: boolean },
): Record<string, AnimeCoverCacheItem> {
  const preferPatch = Boolean(options?.preferPatch);
  const merged: Record<string, AnimeCoverCacheItem> = {};
  const allKeys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
  for (const key of allKeys) {
    const a = local?.[key];
    const b = remote?.[key];
    if (!a && !b) continue;
    if (!a) {
      if (!(b!.unmatched && (b!.matcherVersion ?? 1) < ANIME_MATCHER_VERSION)) {
        merged[key] = b!;
      }
      continue;
    }
    if (!b) {
      if (!(a.unmatched && (a.matcherVersion ?? 1) < ANIME_MATCHER_VERSION)) {
        merged[key] = a;
      }
      continue;
    }
    const aMatched = !a.unmatched && Boolean(a.url || a.id || (a.seriesEpisodes && a.seriesEpisodes > 0));
    const bMatched = !b.unmatched && Boolean(b.url || b.id || (b.seriesEpisodes && b.seriesEpisodes > 0));
    if (aMatched && !bMatched) {
      merged[key] = a;
    } else if (bMatched && !aMatched) {
      merged[key] = b;
    } else if (preferPatch && bMatched) {
      merged[key] = mergeAnimeCoverItems(b, a);
    } else if ((b.matcherVersion ?? 1) > (a.matcherVersion ?? 1)) {
      merged[key] = mergeAnimeCoverItems(b, a);
    } else {
      merged[key] = mergeAnimeCoverItems(a, b);
    }
  }
  return merged;
}

function stripAnimeEditionSuffix(raw: string): string {
  return String(raw || '')
    .replace(/\s*\((?:dublado|legendado|dub|sub|pt-br|portugu[eê]s|portuguese\s+dub|\d{4})\)\s*/gi, ' ')
    .replace(/\s*\[(?:dublado|legendado|dub|sub|pt-br)\]\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const EDITION_DASH_RIGHT_RE =
  /^(?:memorial edition|director'?s cut|extended|final season|golden age|next passage|zero|0|reloaded|part\s*\d+|season\s*\d+|movie|film|ova|ona|special|remaster(?:ed)?|kai|brotherhood)\b/i;

export function extractAnimeSearchQueries(rawTitle: string): string[] {
  const cleaned = stripAnimeEditionSuffix(rawTitle);
  const queries: string[] = [];
  const push = (val: string) => {
    const trimmed = val.trim();
    if (trimmed.length >= 2 && !queries.includes(trimmed)) {
      queries.push(trimmed);
    }
  };

  // Normalize trailing "ZERO" to "0" first so AniList finds "JUJUTSU KAISEN 0" movie reliably
  const zeroNormalized = cleaned.replace(/\bzero\b/gi, '0');
  if (zeroNormalized !== cleaned) {
    push(zeroNormalized);
  }

  // Always keep the full cleaned title before splitting on edition dashes
  // (e.g. "Berserk: The Golden Age Arc - Memorial Edition" must search the full title!),
  // while keeping bilingual en-dash/em-dash titles ("Yomi no Tsugai – Daemons...") searching parts[0] first.
  const hasBilingualDash = /\s+[–—]\s+/.test(cleaned);
  const parts = cleaned.split(/\s+[–—-]\s+/).map((p) => p.trim()).filter((p) => p.length >= 4);
  if (parts.length >= 2 && !EDITION_DASH_RIGHT_RE.test(parts[1])) {
    if (hasBilingualDash) {
      push(parts[0]);
      push(cleaned);
      push(parts[1]);
    } else {
      push(cleaned);
      push(parts[0]);
      push(parts[1]);
    }
  } else {
    push(cleaned);
  }
  const colonIdx = cleaned.indexOf(':');
  if (colonIdx >= 6) {
    const basePart = cleaned.slice(0, colonIdx).trim();
    if (!DISTINCT_EDITION_QUALIFIER_RE.test(cleaned.slice(colonIdx + 1))) {
      push(basePart);
    }
  }
  return queries;
}

function scoreAnimeTitleMatch(
  seriesTitle: string,
  media: Partial<AniListMedia>,
  aliases: Record<string, string> = {},
  expectedSeason?: number | null,
  expectedYear?: number | null,
  observedEpisodeCount?: number | null,
): number {
  if (NON_ANIME_LIVE_ACTION_RE.test(seriesTitle)) return 0;
  const variants = extractAnimeSearchQueries(seriesTitle)
    .map((v) => normalizeZeroTokens(normalizeSearchText(v)))
    .filter(Boolean);
  if (!variants.length) return 0;
  const fullNorm = normalizeZeroTokens(normalizeSearchText(stripAnimeEditionSuffix(seriesTitle)));
  const fullCollapsed = collapseNormalizedKey(fullNorm);

  const candidateTitles = [
    media.id != null ? aliases[String(media.id)] : undefined,
    media.title?.english,
    media.title?.romaji,
    media.title?.native,
    ...(media.synonyms || []),
  ]
    .filter((t): t is string => Boolean(t))
    .map((t) => normalizeZeroTokens(normalizeSearchText(stripAnimeEditionSuffix(t))))
    .filter(Boolean);

  if (!candidateTitles.length) return 0;

  let best = 0;
  const fullFolded = foldRomajiSpellingKey(fullCollapsed);
  for (const cand of candidateTitles) {
    const candCollapsed = collapseNormalizedKey(cand);
    const candFolded = foldRomajiSpellingKey(candCollapsed);
    if (
      fullNorm &&
      (cand === fullNorm ||
        (fullCollapsed && candCollapsed === fullCollapsed) ||
        (fullFolded && candFolded && candFolded === fullFolded))
    ) {
      best = Math.max(best, 100);
      continue;
    }
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      if (!v) continue;
      const vCollapsed = collapseNormalizedKey(v);
      const vFolded = foldRomajiSpellingKey(vCollapsed);
      if (
        cand === v ||
        (vCollapsed && candCollapsed === vCollapsed) ||
        (vFolded && candFolded && candFolded === vFolded)
      ) {
        best = Math.max(best, i === 0 ? 94 : 88);
      } else if (vCollapsed && candCollapsed) {
        if (candCollapsed.startsWith(`${vCollapsed} `) && isSafeAnimePrefixFallback(vCollapsed, candCollapsed)) {
          best = Math.max(best, 80);
        } else if (vCollapsed.startsWith(`${candCollapsed} `) && isSafeAnimePrefixFallback(candCollapsed, vCollapsed)) {
          best = Math.max(best, 80);
        } else if (vFolded && candFolded) {
          if (candFolded.startsWith(`${vFolded} `) && isSafeAnimePrefixFallback(vFolded, candFolded)) {
            best = Math.max(best, 80);
          } else if (vFolded.startsWith(`${candFolded} `) && isSafeAnimePrefixFallback(candFolded, vFolded)) {
            best = Math.max(best, 80);
          }
        }
      }
    }
  }

  if (best <= 0) return 0;

  const isSequelTitle = (t: string) =>
    /(?:\bseason\s*[2-9]|\b[2-9](?:nd|rd|th)\s+season|\bpart\s*[2-9]|\bs[2-9]\b|\b(?:ii|iii|iv)\b)$/i.test(t) ||
    /(?:season\s*[2-9]|[2-9](?:nd|rd|th)\s+season)/i.test(t);

  const candCombined = candidateTitles.join(' | ');
  const queryIsShort = isShortOrMiniTitle(fullNorm);
  const candIsShort = isShortOrMiniTitle(candCombined);
  if (queryIsShort !== candIsShort) {
    best -= 40;
  }

  const queryWantsMovie = /\b(?:0|zero|movie|film|filme|the movie)\b/i.test(fullNorm);
  if (queryWantsMovie) {
    if (media.format === 'MOVIE') best += 12;
    else if (media.format === 'TV' || media.format === 'TV_SHORT') best -= 25;
  } else if (expectedSeason != null && expectedSeason <= 1) {
    if (isSequelTitle(candCombined) && !isSequelNormalizedTitle(fullNorm)) {
      best -= 25;
    }
    if (media.format === 'MOVIE' || media.format === 'SPECIAL' || media.format === 'OVA') {
      best -= 8;
    }
  } else if (expectedSeason != null && expectedSeason >= 2) {
    const seasonRe = new RegExp(
      `(?:season\\s*${expectedSeason}|${expectedSeason}(?:nd|rd|th)\\s+season|part\\s*${expectedSeason})`,
      'i',
    );
    if (seasonRe.test(candCombined)) {
      best += 12;
    }
  }

  const queryWantsShortOrOva = /\b(?:ova|ona|special|especial|shorts?|mini|chibi|recap)\b/i.test(fullNorm);
  if (
    !queryWantsShortOrOva &&
    (media.format === 'OVA' || media.format === 'SPECIAL' || media.format === 'TV_SHORT') &&
    observedEpisodeCount &&
    observedEpisodeCount >= 4
  ) {
    best -= 22;
  }

  const candYear = getMediaReleaseYear(media);
  const effYear = expectedYear ?? extractExplicitTitleYear(seriesTitle);
  if (effYear && candYear) {
    if (effYear === candYear) best += 20;
    else if (Math.abs(effYear - candYear) >= 2) best -= 35;
  } else if (observedEpisodeCount && media.episodes && media.episodes > 0) {
    if (observedEpisodeCount > media.episodes + 2) best -= 30;
  }

  return best;
}

export function findBestAniListCandidate(
  seriesTitle: string,
  candidates: AniListMedia[],
  aliases: Record<string, string> = {},
  expectedSeason?: number | null,
  expectedYear?: number | null,
  observedEpisodeCount?: number | null,
): AniListMedia | null {
  let bestMedia: AniListMedia | null = null;
  let bestScore = 0;
  for (const m of candidates) {
    const score = scoreAnimeTitleMatch(
      seriesTitle,
      m,
      aliases,
      expectedSeason,
      expectedYear,
      observedEpisodeCount,
    );
    if (score > bestScore) {
      bestScore = score;
      bestMedia = m;
    }
  }
  return bestScore >= 75 ? bestMedia : null;
}

interface IndexedAnimeEntry {
  entry: LibraryEntry;
  candidateTitles: string[];
  collapsedTitles: string[];
  candCombined: string;
}

interface AnimeEntryIndex {
  aliasesRef: Record<string, string> | null;
  aliasesEmpty: boolean;
  entryByIdMap: Map<number, LibraryEntry>;
  exactMap: Map<string, IndexedAnimeEntry[]>;
  delimiterBaseMap: Map<string, IndexedAnimeEntry[]>;
  collapsedExactMap: Map<string, IndexedAnimeEntry[]>;
  collapsedPrefixMap: Map<string, IndexedAnimeEntry[]>;
}

const animeEntryIndexCache = new WeakMap<LibraryEntry[], AnimeEntryIndex>();

function isEmptyAliasesRecord(obj: Record<string, string>): boolean {
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) return false;
  }
  return true;
}

const SEQUEL_TITLE_RE =
  /(?:\bseason\s*[2-9]|\b[2-9](?:nd|rd|th)\s+season|\bpart\s*[2-9]|\bs[2-9]\b|\b(?:ii|iii|iv)\b)$/i;
const SEQUEL_INLINE_RE = /(?:season\s*[2-9]|[2-9](?:nd|rd|th)\s+season)/i;

function isSequelNormalizedTitle(t: string): boolean {
  return SEQUEL_TITLE_RE.test(t) || SEQUEL_INLINE_RE.test(t);
}

function extractDelimiterBases(text: string): string[] {
  const bases: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ':') {
      if (i > 0) bases.push(text.slice(0, i));
    } else if (ch === ' ' && text[i + 1] === '-') {
      if (i > 0) bases.push(text.slice(0, i));
    }
  }
  return bases;
}

const COLLAPSE_NON_ALNUM_RE = /[^\p{L}\p{N}]+/gu;

function collapseNormalizedKey(norm: string): string {
  return norm.replace(COLLAPSE_NON_ALNUM_RE, ' ').trim();
}

function collapseTitleKey(text: string): string {
  return collapseNormalizedKey(normalizeSearchText(stripAnimeEditionSuffix(text)));
}

function extractWordPrefixes(collapsed: string, minLength = 6): string[] {
  const out: string[] = [];
  for (let i = 0; i < collapsed.length; i++) {
    if (collapsed.charCodeAt(i) === 32 && i >= minLength) {
      out.push(collapsed.slice(0, i));
    }
  }
  return out;
}

function getAnimeEntryIndex(
  animeEntries: LibraryEntry[],
  aliases: Record<string, string>,
): AnimeEntryIndex {
  const existing = animeEntryIndexCache.get(animeEntries);
  const aliasesEmpty = isEmptyAliasesRecord(aliases);
  if (
    existing &&
    ((aliasesEmpty && existing.aliasesEmpty) || (!aliasesEmpty && existing.aliasesRef === aliases))
  ) {
    return existing;
  }

  const entryByIdMap = new Map<number, LibraryEntry>();
  const exactMap = new Map<string, IndexedAnimeEntry[]>();
  const delimiterBaseMap = new Map<string, IndexedAnimeEntry[]>();
  const collapsedExactMap = new Map<string, IndexedAnimeEntry[]>();
  const collapsedPrefixMap = new Map<string, IndexedAnimeEntry[]>();

  const pushToMap = (map: Map<string, IndexedAnimeEntry[]>, key: string, item: IndexedAnimeEntry) => {
    const arr = map.get(key);
    if (arr) {
      if (arr[arr.length - 1] !== item) arr.push(item);
    } else {
      map.set(key, [item]);
    }
  };

  for (const entry of animeEntries) {
    const media = entry.media;
    if (entry.anilist_id != null) entryByIdMap.set(entry.anilist_id, entry);
    if (media.id != null) entryByIdMap.set(media.id, entry);

    const candidateTitles = [
      !aliasesEmpty && media.id != null ? aliases[String(media.id)] : undefined,
      media.title?.english,
      media.title?.romaji,
      media.title?.native,
      ...(media.synonyms || []),
    ]
      .filter((t): t is string => Boolean(t))
      .map((t) => normalizeSearchText(stripAnimeEditionSuffix(t)))
      .filter(Boolean);

    if (!candidateTitles.length) continue;

    const collapsedTitles: string[] = [];
    const seenExact = new Set<string>();
    const seenBase = new Set<string>();
    const seenCollapsedExact = new Set<string>();
    const seenCollapsedPrefix = new Set<string>();

    const item: IndexedAnimeEntry = {
      entry,
      candidateTitles,
      collapsedTitles,
      candCombined: candidateTitles.join(' | '),
    };

    for (const cand of candidateTitles) {
      if (!seenExact.has(cand)) {
        seenExact.add(cand);
        pushToMap(exactMap, cand, item);
      }
      for (const base of extractDelimiterBases(cand)) {
        if (!seenBase.has(base)) {
          seenBase.add(base);
          pushToMap(delimiterBaseMap, base, item);
        }
      }
      const cKey = collapseNormalizedKey(cand);
      const cFolded = foldRomajiSpellingKey(cKey);
      const keysToIndex = cFolded && cFolded !== cKey ? [cKey, cFolded] : [cKey];
      for (const idxKey of keysToIndex) {
        if (idxKey && !seenCollapsedExact.has(idxKey)) {
          seenCollapsedExact.add(idxKey);
          collapsedTitles.push(idxKey);
          pushToMap(collapsedExactMap, idxKey, item);
          if (idxKey.length >= 6) {
            for (const prefix of extractWordPrefixes(idxKey, 6)) {
              if (!seenCollapsedPrefix.has(prefix)) {
                seenCollapsedPrefix.add(prefix);
                pushToMap(collapsedPrefixMap, prefix, item);
              }
            }
          }
        }
      }
    }
  }

  const built: AnimeEntryIndex = {
    aliasesRef: aliasesEmpty ? null : aliases,
    aliasesEmpty,
    entryByIdMap,
    exactMap,
    delimiterBaseMap,
    collapsedExactMap,
    collapsedPrefixMap,
  };
  animeEntryIndexCache.set(animeEntries, built);
  return built;
}

function scoreIndexedAnimeMatch(
  variants: string[],
  fullNorm: string,
  item: IndexedAnimeEntry,
  expectedSeason?: number | null,
  expectedYear?: number | null,
  observedEpisodeCount?: number | null,
): number {
  let best = 0;
  const fullCollapsed = collapseNormalizedKey(fullNorm);
  const fullFolded = foldRomajiSpellingKey(fullCollapsed);
  for (const candRaw of item.candidateTitles) {
    const cand = normalizeZeroTokens(candRaw);
    const candCollapsed = collapseNormalizedKey(cand);
    const candFolded = foldRomajiSpellingKey(candCollapsed);
    if (
      fullNorm &&
      (cand === fullNorm ||
        (fullCollapsed && candCollapsed === fullCollapsed) ||
        (fullFolded && candFolded && candFolded === fullFolded))
    ) {
      best = Math.max(best, 100);
      continue;
    }
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      if (!v) continue;
      const vCollapsed = collapseNormalizedKey(v);
      const vFolded = foldRomajiSpellingKey(vCollapsed);
      if (
        cand === v ||
        (vCollapsed && candCollapsed === vCollapsed) ||
        (vFolded && candFolded && candFolded === vFolded)
      ) {
        best = Math.max(best, i === 0 ? 94 : 88);
      } else if (v.length >= 10 && vCollapsed && candCollapsed) {
        if (candCollapsed.startsWith(`${vCollapsed} `) && isSafeAnimePrefixFallback(vCollapsed, candCollapsed)) {
          best = Math.max(best, 80);
        } else if (vCollapsed.startsWith(`${candCollapsed} `) && isSafeAnimePrefixFallback(candCollapsed, vCollapsed)) {
          best = Math.max(best, 80);
        } else if (vFolded && candFolded) {
          if (candFolded.startsWith(`${vFolded} `) && isSafeAnimePrefixFallback(vFolded, candFolded)) {
            best = Math.max(best, 80);
          } else if (vFolded.startsWith(`${candFolded} `) && isSafeAnimePrefixFallback(candFolded, vFolded)) {
            best = Math.max(best, 80);
          }
        }
      }
    }
  }

  if (best <= 0) return 0;

  const media = item.entry.media;
  if (isShortOrMiniTitle(fullNorm) !== isShortOrMiniTitle(item.candCombined)) {
    best -= 40;
  }

  const queryWantsMovie = /\b(?:0|zero|movie|film|filme|the movie)\b/i.test(fullNorm);
  if (queryWantsMovie) {
    if (media.format === 'MOVIE') best += 12;
    else if (media.format === 'TV' || media.format === 'TV_SHORT') best -= 25;
  } else if (expectedSeason != null && expectedSeason <= 1) {
    if (isSequelNormalizedTitle(item.candCombined) && !isSequelNormalizedTitle(fullNorm)) {
      best -= 25;
    }
    if (media.format === 'MOVIE' || media.format === 'SPECIAL' || media.format === 'OVA') {
      best -= 8;
    }
  } else if (expectedSeason != null && expectedSeason >= 2) {
    const seasonRe = new RegExp(
      `(?:season\\s*${expectedSeason}|${expectedSeason}(?:nd|rd|th)\\s+season|part\\s*${expectedSeason})`,
      'i',
    );
    if (seasonRe.test(item.candCombined)) {
      best += 12;
    }
  } else if (
    !isSequelNormalizedTitle(fullNorm) &&
    isSequelNormalizedTitle(item.candCombined) &&
    item.entry.status === 'PLANNING' &&
    (item.entry.progress || 0) === 0
  ) {
    best -= 35;
  }

  const candYear = getMediaReleaseYear(media);
  if (expectedYear && candYear) {
    if (expectedYear === candYear) best += 20;
    else if (Math.abs(expectedYear - candYear) >= 2) best -= 35;
  } else if (expectedSeason != null && observedEpisodeCount && media.episodes && media.episodes > 0) {
    if (observedEpisodeCount > media.episodes + 2) best -= 30;
  }

  return best;
}

export function findBestAnimeEntryForSeries(
  seriesTitle: string,
  animeEntries: LibraryEntry[],
  aliases: Record<string, string> = {},
  expectedSeason?: number | null,
  expectedYear?: number | null,
  observedEpisodeCount?: number | null,
): LibraryEntry | null {
  if (!seriesTitle || !animeEntries.length) return null;
  if (NON_ANIME_LIVE_ACTION_RE.test(seriesTitle)) return null;
  const effYear = expectedYear ?? extractExplicitTitleYear(seriesTitle);
  const variants = extractAnimeSearchQueries(seriesTitle)
    .map((v) => normalizeZeroTokens(normalizeSearchText(v)))
    .filter(Boolean);
  if (!variants.length) return null;
  const fullNorm = normalizeZeroTokens(normalizeSearchText(stripAnimeEditionSuffix(seriesTitle)));

  const index = getAnimeEntryIndex(animeEntries, aliases);
  const candidateSet = new Set<IndexedAnimeEntry>();

  if (fullNorm) {
    const exactFull = index.exactMap.get(fullNorm);
    if (exactFull) for (const item of exactFull) candidateSet.add(item);
  }
  for (const v of variants) {
    const exact = index.exactMap.get(v);
    if (exact) for (const item of exact) candidateSet.add(item);
    if (v.length >= 10) {
      const byBase = index.delimiterBaseMap.get(v);
      if (byBase) for (const item of byBase) candidateSet.add(item);
      for (const base of extractDelimiterBases(v)) {
        const exactBase = index.exactMap.get(base);
        if (exactBase) for (const item of exactBase) candidateSet.add(item);
      }
    }
  }

  let bestEntry: LibraryEntry | null = null;
  let bestScore = 0;
  for (const item of candidateSet) {
    const score = scoreIndexedAnimeMatch(
      variants,
      fullNorm,
      item,
      expectedSeason,
      effYear,
      observedEpisodeCount,
    );
    if (score > bestScore) {
      bestScore = score;
      bestEntry = item.entry;
    }
  }
  if (bestScore >= 75 && bestEntry) return bestEntry;

  // O(1) indexed fallback: punctuation-stripped franchise/subtitle match (e.g. "Yu-Gi-Oh! Duel Monsters" -> "Yu-Gi-Oh!")
  // Strictly guarded against matching distinct movies/editions/unrelated titles!
  const collapsedFull = collapseNormalizedKey(fullNorm);
  const foldedFull = foldRomajiSpellingKey(collapsedFull);
  if (collapsedFull.length >= 6) {
    const fallbackCandidates = new Set<IndexedAnimeEntry>();
    for (const lookupKey of foldedFull && foldedFull !== collapsedFull ? [collapsedFull, foldedFull] : [collapsedFull]) {
      const exactCollapsed = index.collapsedExactMap.get(lookupKey);
      if (exactCollapsed) for (const item of exactCollapsed) fallbackCandidates.add(item);
      const prefixCollapsed = index.collapsedPrefixMap.get(lookupKey);
      if (prefixCollapsed) for (const item of prefixCollapsed) fallbackCandidates.add(item);
      for (const prefix of extractWordPrefixes(lookupKey, 6)) {
        const exactPrefix = index.collapsedExactMap.get(prefix);
        if (exactPrefix) for (const item of exactPrefix) fallbackCandidates.add(item);
      }
    }

    if (fallbackCandidates.size > 0) {
      const queryIsSequel = isSequelNormalizedTitle(collapsedFull);
      const queryIsShort = isShortOrMiniTitle(collapsedFull);
      let fallbackBest: LibraryEntry | null = null;
      let fallbackScore = 0;
      for (const item of fallbackCandidates) {
        let localBest = 0;
        for (const cKeyRaw of item.collapsedTitles) {
          const cKey = normalizeZeroTokens(cKeyRaw);
          const cFolded = foldRomajiSpellingKey(cKey);
          if (cKey === collapsedFull || (foldedFull && cFolded && cFolded === foldedFull)) {
            localBest = Math.max(localBest, 96);
          } else if (
            cKey.length >= 6 &&
            ((collapsedFull.startsWith(`${cKey} `) && isSafeAnimePrefixFallback(cKey, collapsedFull)) ||
              (cKey.startsWith(`${collapsedFull} `) && isSafeAnimePrefixFallback(collapsedFull, cKey)) ||
              (foldedFull &&
                cFolded &&
                ((foldedFull.startsWith(`${cFolded} `) && isSafeAnimePrefixFallback(cFolded, foldedFull)) ||
                  (cFolded.startsWith(`${foldedFull} `) && isSafeAnimePrefixFallback(foldedFull, cFolded)))))
          ) {
            if (isSequelNormalizedTitle(cKey) === queryIsSequel) {
              localBest = Math.max(localBest, 82);
            }
          }
        }
        if (localBest > 0) {
          if (queryIsShort !== isShortOrMiniTitle(item.candCombined)) {
            localBest -= 40;
          }
          const fmt = item.entry.media.format;
          const queryWantsMovie = /\b(?:0|zero|movie|film|filme|the movie)\b/i.test(collapsedFull);
          if (queryWantsMovie && fmt === 'MOVIE') {
            localBest += 10;
          } else if (queryWantsMovie && fmt === 'TV') {
            localBest -= 25;
          } else if (expectedSeason != null && expectedSeason <= 1 && (fmt === 'MOVIE' || fmt === 'SPECIAL' || fmt === 'OVA')) {
            localBest -= 10;
          } else if (
            expectedSeason == null &&
            !queryIsSequel &&
            isSequelNormalizedTitle(item.candCombined) &&
            item.entry.status === 'PLANNING' &&
            (item.entry.progress || 0) === 0
          ) {
            localBest -= 35;
          }
          const candYear = getMediaReleaseYear(item.entry.media);
          if (effYear && candYear) {
            if (effYear === candYear) localBest += 20;
            else if (Math.abs(effYear - candYear) >= 2) localBest -= 35;
          } else if (expectedSeason != null && observedEpisodeCount && item.entry.media.episodes && item.entry.media.episodes > 0) {
            if (observedEpisodeCount > item.entry.media.episodes + 2) localBest -= 30;
          }
          if (localBest > fallbackScore) {
            fallbackScore = localBest;
            fallbackBest = item.entry;
          }
        }
      }
      if (fallbackScore >= 78 && fallbackBest) return fallbackBest;
    }
  }

  return null;
}

export function resolveMatchedAnimeEntryForGroup(
  group: AnimeSeriesGroup,
  animeEntries: LibraryEntry[],
  aliases: Record<string, string> = {},
  meta?: AnimeSeriesMetadata | null,
  cachedCover?: AnimeCoverCacheItem | null,
): LibraryEntry | null {
  if (!animeEntries.length) return null;
  const index = getAnimeEntryIndex(animeEntries, aliases);
  if (meta?.anilistId) {
    const direct = index.entryByIdMap.get(meta.anilistId);
    if (direct) return direct;
  }
  const candidateTitle = meta?.customTitle?.trim() || group.title;
  if (NON_ANIME_LIVE_ACTION_RE.test(candidateTitle)) return null;
  const expectedYear = extractGroupYearHint(group, candidateTitle);
  const observedEpCount = extractGroupMaxEpisodeHint(group.rows);
  const singleSeason = inferGroupSingleSeason(group.rows);
  const isMultiSeasonGroup = singleSeason == null;
  const candidateIsSequel = isSequelNormalizedTitle(normalizeSearchText(candidateTitle));
  if (cachedCover && !cachedCover.unmatched && cachedCover.id) {
    const byCache = index.entryByIdMap.get(cachedCover.id);
    const cacheCompatible = isCompatibleCachedAnimeMatch(
      candidateTitle,
      cachedCover.title,
      aliases,
      byCache?.media,
    );
    if (byCache && cacheCompatible) {
      const cachedYear = getMediaReleaseYear(byCache.media);
      const yearMismatch = Boolean(expectedYear && cachedYear && Math.abs(expectedYear - cachedYear) >= 2);
      const isStrongTvTitleMatch =
        byCache.media.format === 'TV' &&
        !yearMismatch &&
        scoreAnimeTitleMatch(candidateTitle, byCache.media, aliases, singleSeason, expectedYear, null) >= 88;
      const epOverflow = Boolean(
        !isMultiSeasonGroup &&
          !expectedYear &&
          !isStrongTvTitleMatch &&
          observedEpCount &&
          byCache.media.episodes &&
          byCache.media.episodes > 0 &&
          observedEpCount > byCache.media.episodes + 2,
      );
      const planningSequelMismatch = Boolean(
        isMultiSeasonGroup &&
          !expectedYear &&
          !candidateIsSequel &&
          byCache.status === 'PLANNING' &&
          (byCache.progress || 0) === 0 &&
          isSequelNormalizedTitle(
            normalizeSearchText(
              [byCache.media.title?.english, byCache.media.title?.romaji, ...(byCache.media.synonyms || [])]
                .filter(Boolean)
                .join(' | '),
            ),
          ),
      );
      if (!yearMismatch && !epOverflow && !planningSequelMismatch) return byCache;
    }
  }
  if (isUnidentifiedWatchTitle(candidateTitle)) return null;
  return findBestAnimeEntryForSeries(
    candidateTitle,
    animeEntries,
    aliases,
    singleSeason,
    expectedYear,
    observedEpCount,
  );
}

export function compareWatchEventsByDayAndEpisode(a: WatchEvent, b: WatchEvent): number {
  const dayA = String(a.date || '').slice(0, 10);
  const dayB = String(b.date || '').slice(0, 10);
  if (dayA !== dayB) {
    return dayB.localeCompare(dayA);
  }
  const seasonA =
    a.season != null && Number.isFinite(Number(a.season))
      ? Number(a.season)
      : Number.MIN_SAFE_INTEGER;
  const seasonB =
    b.season != null && Number.isFinite(Number(b.season))
      ? Number(b.season)
      : Number.MIN_SAFE_INTEGER;
  if (seasonA !== seasonB) return seasonB - seasonA;
  const epA =
    a.episode != null && Number.isFinite(Number(a.episode))
      ? Number(a.episode)
      : Number.MIN_SAFE_INTEGER;
  const epB =
    b.episode != null && Number.isFinite(Number(b.episode))
      ? Number(b.episode)
      : Number.MIN_SAFE_INTEGER;
  if (epA !== epB) return epB - epA;
  return String(b.date || '').localeCompare(String(a.date || ''));
}

export function inferGroupSingleSeason(rows: WatchEvent[]): number | null {
  const seasons = new Set<number>();
  for (const r of rows) {
    if (r.season != null && Number.isFinite(Number(r.season))) {
      seasons.add(Number(r.season));
    } else {
      return null;
    }
  }
  if (seasons.size !== 1) return null;
  const [only] = [...seasons];
  return only >= 0 ? only : null;
}

export function getGroupLatestThumbnail(rows: WatchEvent[]): string {
  let bestDate = '';
  let bestThumb = '';
  for (const r of rows) {
    if (!isSafeHttpUrl(r.thumbnail)) continue;
    const d = r.date || '';
    if (!bestThumb || d > bestDate) {
      bestDate = d;
      bestThumb = r.thumbnail!;
    }
  }
  return bestThumb;
}

export function resolveEffectiveAnimeMetadata(
  rows: WatchEvent[],
  savedMeta?: AnimeSeriesMetadata | null,
  matchedMedia?: Partial<AniListMedia> | null,
  cached?: AnimeCoverCacheItem | null,
): AnimeSeriesMetadata | undefined {
  const singleSeason = inferGroupSingleSeason(rows);
  if (singleSeason == null) {
    const multiSeasonTotal =
      (savedMeta?.seriesEpisodes && savedMeta.seriesEpisodes > 0 ? savedMeta.seriesEpisodes : null) ??
      (cached?.seriesEpisodes && cached.seriesEpisodes > 0 ? cached.seriesEpisodes : null);
    if (
      multiSeasonTotal &&
      multiSeasonTotal > 0 &&
      (!savedMeta?.confirmed ||
        !savedMeta.episodes ||
        savedMeta.season !== undefined ||
        savedMeta.seriesEpisodes === multiSeasonTotal ||
        multiSeasonTotal > savedMeta.episodes)
    ) {
      return {
        userStatus: savedMeta?.userStatus ?? null,
        confirmed: true,
        episodes: multiSeasonTotal,
        seriesEpisodes: multiSeasonTotal,
        anilistId: matchedMedia?.id ?? cached?.id ?? savedMeta?.anilistId,
        customTitle: savedMeta?.customTitle ?? null,
      };
    }
    if (savedMeta?.confirmed && savedMeta.episodes && savedMeta.episodes > 0) {
      return savedMeta;
    }
    // Safe immediate fallback for single long-running AniList entries (e.g. Yu-Gi-Oh! Duel Monsters 224 eps)
    // when Jellyfin splits the show into multiple local seasons before seriesEpisodes finishes loading.
    const publishedSingle =
      publishedAnimeCount(matchedMedia) ??
      (cached && !cached.unmatched
        ? publishedAnimeCount({
            status: cached.status,
            episodes: cached.episodes,
            nextAiringEpisode: cached.nextAiringEpisode,
          })
        : null);
    const maxObservedEp = rows.reduce((max, r) => {
      const ep = Number(r.episode);
      return Number.isFinite(ep) && ep > max ? ep : max;
    }, 0);
    if (publishedSingle && publishedSingle >= 50 && (publishedSingle >= maxObservedEp || publishedSingle >= 100)) {
      return {
        userStatus: savedMeta?.userStatus ?? null,
        confirmed: true,
        episodes: publishedSingle,
        seriesEpisodes: publishedSingle,
        anilistId: matchedMedia?.id ?? cached?.id ?? savedMeta?.anilistId,
        customTitle: savedMeta?.customTitle ?? null,
      };
    }
    const nonNullSeasons = new Set<number>();
    let maxNonNullSeason = 0;
    for (const r of rows) {
      if (r.season != null && Number.isFinite(Number(r.season))) {
        const sNum = Number(r.season);
        nonNullSeasons.add(sNum);
        if (sNum > maxNonNullSeason) maxNonNullSeason = sNum;
      }
    }
    if (
      publishedSingle &&
      publishedSingle > 0 &&
      (nonNullSeasons.size <= 1 || maxNonNullSeason <= 1)
    ) {
      return {
        userStatus: savedMeta?.userStatus ?? null,
        confirmed: true,
        episodes: publishedSingle,
        seriesEpisodes: publishedSingle,
        anilistId: matchedMedia?.id ?? cached?.id ?? savedMeta?.anilistId,
        customTitle: savedMeta?.customTitle ?? null,
      };
    }
    return savedMeta ?? undefined;
  }

  if (savedMeta?.confirmed && savedMeta.episodes && savedMeta.episodes > 0) {
    return savedMeta;
  }

  const publishedFromMedia = publishedAnimeCount(matchedMedia);
  const publishedFromCache = cached
    ? publishedAnimeCount({
        status: cached.status,
        episodes: cached.episodes,
        nextAiringEpisode: cached.nextAiringEpisode,
      })
    : null;
  const published = publishedFromMedia ?? publishedFromCache;
  if (!published || published <= 0) return savedMeta ?? undefined;

  return {
    userStatus: savedMeta?.userStatus ?? null,
    confirmed: true,
    season: singleSeason,
    episodes: published,
    anilistId: matchedMedia?.id ?? cached?.id ?? savedMeta?.anilistId,
    seriesEpisodes: savedMeta?.seriesEpisodes ?? cached?.seriesEpisodes ?? undefined,
    customTitle: savedMeta?.customTitle ?? null,
  };
}

const WATCH_PROVIDER_LABELS: Record<string, string> = {
  crunchyroll: 'Crunchyroll',
  jellyfin: 'Jellyfin',
  plex: 'Plex',
  netflix: 'Netflix',
  primevideo: 'Prime Video',
  disneyplus: 'Disney+',
  max: 'Max',
  hbo: 'Max',
  letterboxd: 'Letterboxd',
};

export function formatWatchProviderLabel(provider?: string | null): string {
  const key = (provider || 'crunchyroll').trim().toLowerCase();
  return WATCH_PROVIDER_LABELS[key] || provider || 'Crunchyroll';
}

export function formatDisplayJellyfinLibraryName(
  raw?: string | null,
  options?: { omitGeneric?: boolean },
): string {
  const original = String(raw || '').trim();
  if (!original) return '';
  let cleaned = original
    .replace(/\s*\(\s*(?:movies|films?|tv\s*shows?|shows?|series|animes?)\s*\)\s*$/i, '')
    .trim();
  const low = cleaned.toLowerCase();
  if (low === 'movies' || low === 'movie' || low === 'films' || low === 'film') {
    cleaned = 'Filmes';
  } else if (low === 'tv shows' || low === 'tv show' || low === 'shows' || low === 'series') {
    cleaned = 'Séries';
  }
  if (options?.omitGeneric) {
    const cleanedLow = cleaned.toLowerCase();
    if (!cleanedLow || cleanedLow === 'filmes' || cleanedLow === 'séries' || cleanedLow === 'series' || cleanedLow === 'movies') {
      return '';
    }
  }
  return cleaned;
}

/**
 * Retorna UMA única plataforma de streaming principal para exibição no card/cabeçalho:
 * - Ignora `letterboxd` (é plataforma de reviews, não de streaming).
 * - Prioriza a primeira plataforma em que o usuário assistiu (menor data válida).
 * - Em empate ou sem data, segue `providerPriorityRank`.
 */
export function resolvePrimaryStreamingProvider(rows: WatchEvent[]): string | null {
  const nonCrPrefixRe = /^(?:jf|jellyfin|plex|netflix|prime|primevideo|disney|disneyplus|max|hbo|letterboxd|manual|tmdb)(?:[:_-]|$)/i;
  const streamingRows = rows.filter((r) => {
    const raw = (r.provider || '').trim().toLowerCase();
    if (raw === 'letterboxd' || raw === 'manual') return false;
    if (!raw) {
      if (r.media_kind === 'series' || r.media_kind === 'movie') return false;
      if (nonCrPrefixRe.test(String(r.id || '')) || nonCrPrefixRe.test(String(r.series_id || ''))) {
        return false;
      }
      return true;
    }
    return true;
  });
  if (!streamingRows.length) return null;

  const resolveRowProvider = (r: WatchEvent): string =>
    (r.provider || 'crunchyroll').trim().toLowerCase();

  let bestProvider = resolveRowProvider(streamingRows[0]);
  let bestTs = Number.POSITIVE_INFINITY;
  let bestRank = providerPriorityRank(bestProvider);

  for (const r of streamingRows) {
    const p = resolveRowProvider(r);
    const rawTs = r.date ? Date.parse(r.date) : Number.NaN;
    const ts = Number.isFinite(rawTs) ? rawTs : Number.POSITIVE_INFINITY;
    const rank = providerPriorityRank(p);
    if (ts < bestTs || (ts === bestTs && rank < bestRank)) {
      bestTs = ts;
      bestRank = rank;
      bestProvider = p;
    }
  }
  return bestProvider;
}

/**
 * Mescla grupos duplicados entre idiomas/plataformas que apontam para o MESMO TMDB ID (filmes/séries)
 * ou mesmo AniList ID (animes), unificando todas as reproduções e links verificados num único card.
 */
export function mergeWatchGroupsByResolvedIds(
  groups: AnimeSeriesGroup[],
  tmdbCoverCache: Record<string, { id?: number; mediaType?: string; unmatched?: boolean }> = {},
  animeCoverCache: Record<string, { id?: number; unmatched?: boolean }> = {},
  animeMetadata?: Record<
    string,
    Pick<AnimeSeriesMetadata, 'anilistId' | 'tmdbId' | 'tmdbMediaType'> | undefined
  >,
  animeEntries?: LibraryEntry[],
  aliases: Record<string, string> = {},
): AnimeSeriesGroup[] {
  if (!groups.length) return groups;

  // Union-Find equivalence classes so groups sharing TMDB ID OR AniList ID collapse together
  // (e.g. Group A has { tmdb, anilist }, Group B has { tmdb }, Group C has { anilist }).
  const parent = groups.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    let cur = i;
    while (cur !== root) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const firstIndexByKey = new Map<string, number>();
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const tmdb = tmdbCoverCache[g.id];
    const anime = animeCoverCache[g.id];
    const manualMeta = animeMetadata?.[g.id];
    const keys: string[] = [];

    const resolvedTmdbId =
      manualMeta?.tmdbId && manualMeta.tmdbId > 0
        ? manualMeta.tmdbId
        : tmdb && !tmdb.unmatched && tmdb.id && tmdb.id > 0
          ? tmdb.id
          : 0;
    if (resolvedTmdbId > 0) {
      const mType =
        manualMeta?.tmdbMediaType === 'tv' || manualMeta?.tmdbMediaType === 'movie'
          ? manualMeta.tmdbMediaType
          : tmdb?.mediaType === 'tv' || tmdb?.mediaType === 'movie'
            ? tmdb.mediaType
            : isMovieWatchGroup(g)
              ? 'movie'
              : 'tv';
      keys.push(`tmdb:${mType}:${resolvedTmdbId}`);
    }

    let resolvedAniListId =
      manualMeta?.anilistId && manualMeta.anilistId > 0
        ? manualMeta.anilistId
        : anime && !anime.unmatched && anime.id && anime.id > 0
          ? anime.id
          : 0;
    if (resolvedAniListId <= 0 && animeEntries?.length) {
      const matchedEntry = resolveMatchedAnimeEntryForGroup(
        g,
        animeEntries,
        aliases,
        undefined,
        anime as AnimeCoverCacheItem | undefined,
      );
      if (matchedEntry?.anilist_id && matchedEntry.anilist_id > 0) {
        resolvedAniListId = matchedEntry.anilist_id;
      }
    }
    if (resolvedAniListId > 0) {
      keys.push(`anilist:${resolvedAniListId}`);
    }

    for (const k of keys) {
      const prev = firstIndexByKey.get(k);
      if (prev !== undefined) union(prev, i);
      else firstIndexByKey.set(k, i);
    }
  }

  const clusterByRoot = new Map<number, AnimeSeriesGroup[]>();
  for (let i = 0; i < groups.length; i++) {
    const root = find(i);
    const list = clusterByRoot.get(root) || [];
    list.push(groups[i]);
    clusterByRoot.set(root, list);
  }

  const emittedRoots = new Set<number>();
  const out: AnimeSeriesGroup[] = [];

  for (let i = 0; i < groups.length; i++) {
    const root = find(i);
    if (emittedRoots.has(root)) continue;
    emittedRoots.add(root);

    const peers = clusterByRoot.get(root) || [];
    if (peers.length <= 1) {
      out.push(peers[0]);
      continue;
    }

    const sortedPeers = [...peers].sort((a, b) => {
      const pa = Math.min(...a.rows.map((r) => providerPriorityRank(r.provider)));
      const pb = Math.min(...b.rows.map((r) => providerPriorityRank(r.provider)));
      if (pa !== pb) return pa - pb;
      return b.rows.length - a.rows.length;
    });

    const primary = sortedPeers[0];
    const seenRowIds = new Set<string>();
    const combinedRows: WatchEvent[] = [];
    const combinedYears = new Set<string>();
    let latestDate = '';
    let completeCount = 0;

    for (const peer of sortedPeers) {
      for (const r of peer.rows) {
        if (seenRowIds.has(r.id)) continue;
        seenRowIds.add(r.id);
        combinedRows.push(r);
        if (r.completed) completeCount++;
        if (r.date) {
          combinedYears.add(r.date.slice(0, 4));
          latestDate = pickLaterIsoDate(latestDate, r.date);
        }
      }
    }

    out.push({
      id: primary.id,
      title: primary.title,
      rows: combinedRows,
      completeCount,
      uniqueEpisodeCount: countUniqueCompletedEpisodes(combinedRows, {
        excludeMoviesAndSpecials: true,
        groupTitle: primary.title,
      }).count,
      years: combinedYears,
      latestDate,
    });
  }

  return out;
}

/**
 * Consolida episódios soltos `<Episódio>-<Série>` sob a série-pai já existente no catálogo
 * (ou agrupa múltiplos episódios soltos da mesma série / sinal forte) EXCLUSIVAMENTE na camada
 * de exibição em memória — sem alterar `group.id` no banco e protegendo 100% dos grupos que
 * possuem `savedMeta.tmdbId` ou `categoryOverrides[group.id]` próprios.
 */
export function consolidateLooseEpisodeWatchGroups(
  groups: AnimeSeriesGroup[],
  animeMetadata: Record<string, Pick<AnimeSeriesMetadata, 'tmdbId'> | undefined> = {},
  categoryOverrides: Record<string, 'anime' | 'series' | 'movie' | undefined> = {},
): AnimeSeriesGroup[] {
  if (!Array.isArray(groups) || groups.length <= 1) return groups;

  const isProtected = (g: AnimeSeriesGroup): boolean =>
    Boolean(animeMetadata?.[g.id]?.tmdbId) || Boolean(categoryOverrides?.[g.id]);

  // 1) Índice de séries-pai elegíveis já existentes no catálogo (ignora pontuação final e sufixo "(AAAA)")
  const parentByNormKey = new Map<string, AnimeSeriesGroup>();
  for (const g of groups) {
    if (!g || isUnidentifiedWatchTitle(g.title) || isNonWorkNoiseTitle(g.title)) continue;
    if (categoryOverrides?.[g.id] === 'movie' || isMovieWatchGroup(g)) continue;
    const normKey = normalizeCrossPlatformTitleKey(stripTrailingLoosePunctuation(g.title));
    if (!normKey || normKey.length < 3) continue;
    const hasLooseOwn = extractLooseEpisodeDashCandidates(g.title).some(
      (c) => c.tightHyphen && c.isStrongSignal,
    );
    if (hasLooseOwn) continue;
    const existing = parentByNormKey.get(normKey);
    if (!existing) {
      parentByNormKey.set(normKey, g);
      continue;
    }
    const rankNew = Math.min(...g.rows.map((r) => providerPriorityRank(r.provider)));
    const rankOld = Math.min(...existing.rows.map((r) => providerPriorityRank(r.provider)));
    if (rankNew < rankOld || (rankNew === rankOld && g.rows.length > existing.rows.length)) {
      parentByNormKey.set(normKey, g);
    }
  }

  // 2) Pré-passa candidatos `<Episódio>-<Série>` e `<Série>: <Episódio>` para grupos desprotegidos
  type LooseMatch = {
    group: AnimeSeriesGroup;
    showKey: string;
    showTitle: string;
    episodeTitle: string;
    parent: AnimeSeriesGroup | null;
    isStrongSignal: boolean;
  };
  const matchByGroupId = new Map<string, LooseMatch>();
  const orphanBuckets = new Map<string, LooseMatch[]>();

  for (const g of groups) {
    if (!g || isProtected(g)) continue;
    if (isUnidentifiedWatchTitle(g.title) || isNonWorkNoiseTitle(g.title)) continue;

    let matched: LooseMatch | null = null;

    // 2a) Separador por hífen (`<Episódio>-<Série>`)
    if (/[-–—]/.test(g.title)) {
      const candidates = extractLooseEpisodeDashCandidates(g.title);
      if (candidates.length > 0) {
        // Prioriza match exato com série-pai existente no catálogo (lado direito mais longo primeiro)
        const sortedByLen = [...candidates].sort((a, b) => b.showTitle.length - a.showTitle.length);
        for (const c of sortedByLen) {
          if (!c.tightHyphen && !c.isStrongSignal) continue;
          const showKey = normalizeCrossPlatformTitleKey(stripTrailingLoosePunctuation(c.showTitle));
          if (!showKey || showKey.length < 3) continue;
          const parent = parentByNormKey.get(showKey);
          if (parent && parent.id !== g.id) {
            matched = {
              group: g,
              showKey,
              showTitle: c.showTitle,
              episodeTitle: c.episodeTitle,
              parent,
              isStrongSignal: c.isStrongSignal,
            };
            break;
          }
        }

        if (!matched) {
          const strong = sortedByLen.find(
            (c) => c.tightHyphen && (c.isStrongSignal || (!c.episodeTitle.includes(':') && c.showTitle.split(/\s+/).length >= 2)),
          );
          if (strong) {
            const showKey = normalizeCrossPlatformTitleKey(stripTrailingLoosePunctuation(strong.showTitle));
            if (showKey && showKey.length >= 3) {
              matched = {
                group: g,
                showKey,
                showTitle: strong.showTitle,
                episodeTitle: strong.episodeTitle,
                parent: null,
                isStrongSignal: strong.isStrongSignal,
              };
            }
          }
        }
      }
    }

    // 2b) Separador por dois-pontos (`<Série>: <Episódio>` ou `Inside <Série>: S4 Ep1–6`)
    if (!matched && g.title.includes(':')) {
      const colonCandidates = extractLooseEpisodeColonCandidates(g.title);
      const hasMultiSeasonOwn = g.rows.some((r) => (r.season ?? 0) > 1);
      const isShortGroup = g.rows.length <= 2 && !hasMultiSeasonOwn;
      // Prioriza prefixo mais longo / Inside-wrapper com marcador explícito
      const sortedColon = [...colonCandidates].sort(
        (a, b) =>
          Number(b.hasExplicitEpisodeSuffix) - Number(a.hasExplicitEpisodeSuffix) ||
          Number(b.isInsideWrapper) - Number(a.isInsideWrapper) ||
          b.showTitle.length - a.showTitle.length,
      );
      for (const c of sortedColon) {
        if (!c.hasExplicitEpisodeSuffix && !isShortGroup) continue;
        const showKey = normalizeCrossPlatformTitleKey(stripTrailingLoosePunctuation(c.showTitle));
        if (!showKey || showKey.length < 4) continue;
        const parent = parentByNormKey.get(showKey);
        if (parent && parent.id !== g.id) {
          matched = {
            group: g,
            showKey,
            showTitle: c.showTitle,
            episodeTitle: c.episodeTitle,
            parent,
            isStrongSignal: c.hasExplicitEpisodeSuffix,
          };
          break;
        }
      }
    }

    if (!matched) continue;
    matchByGroupId.set(g.id, matched);
    if (!matched.parent) {
      const list = orphanBuckets.get(matched.showKey) || [];
      list.push(matched);
      orphanBuckets.set(matched.showKey, list);
    }
  }

  // 3) Monta absorções (para séries-pai existentes ou clusters órfãos com >= 2 episódios / sinal forte)
  const absorbedIds = new Set<string>();
  const extraRowsByParentId = new Map<string, WatchEvent[]>();
  const synthesizedGroups = new Map<string, AnimeSeriesGroup>();

  const toDisplayRow = (r: WatchEvent, episodeTitle: string): WatchEvent => {
    const cleanTitle = String(r.title || '').trim();
    const needsEpTitle =
      !cleanTitle || /^(?:filme|movie|epis[oó]dio|episode)$/i.test(cleanTitle);
    return needsEpTitle && episodeTitle
      ? { ...r, title: episodeTitle, media_kind: r.media_kind === 'movie' ? 'series' : r.media_kind }
      : r;
  };

  for (const m of matchByGroupId.values()) {
    if (!m.parent) continue;
    absorbedIds.add(m.group.id);
    const list = extraRowsByParentId.get(m.parent.id) || [];
    for (const r of m.group.rows) {
      list.push(toDisplayRow(r, m.episodeTitle));
    }
    extraRowsByParentId.set(m.parent.id, list);
  }

  for (const list of orphanBuckets.values()) {
    const shouldPromote = list.length >= 2 || list.some((m) => m.isStrongSignal);
    if (!shouldPromote) continue;
    const sorted = [...list].sort((a, b) => {
      const pa = Math.min(...a.group.rows.map((r) => providerPriorityRank(r.provider)));
      const pb = Math.min(...b.group.rows.map((r) => providerPriorityRank(r.provider)));
      if (pa !== pb) return pa - pb;
      return b.group.rows.length - a.group.rows.length;
    });
    const anchor = sorted[0];
    const seenRowIds = new Set<string>();
    const combinedRows: WatchEvent[] = [];
    const combinedYears = new Set<string>();
    let latestDate = '';
    let completeCount = 0;

    for (const m of sorted) {
      if (m.group.id !== anchor.group.id) absorbedIds.add(m.group.id);
      for (const rawRow of m.group.rows) {
        if (seenRowIds.has(rawRow.id)) continue;
        seenRowIds.add(rawRow.id);
        const r = toDisplayRow(rawRow, m.episodeTitle);
        combinedRows.push(r);
        if (r.completed) completeCount++;
        if (r.date) {
          combinedYears.add(r.date.slice(0, 4));
          latestDate = pickLaterIsoDate(latestDate, r.date);
        }
      }
    }

    synthesizedGroups.set(anchor.group.id, {
      id: anchor.group.id,
      title: anchor.showTitle,
      rows: combinedRows,
      completeCount,
      uniqueEpisodeCount: countUniqueCompletedEpisodes(combinedRows, {
        excludeMoviesAndSpecials: true,
        groupTitle: anchor.showTitle,
      }).count,
      years: combinedYears,
      latestDate,
    });
  }

  const result: AnimeSeriesGroup[] = [];
  for (const g of groups) {
    if (absorbedIds.has(g.id)) continue;
    const synth = synthesizedGroups.get(g.id);
    if (synth) {
      const extra = extraRowsByParentId.get(g.id);
      if (!extra?.length) {
        result.push(synth);
        continue;
      }
      const seen = new Set(synth.rows.map((r) => r.id));
      const rows = [...synth.rows];
      const years = new Set(synth.years);
      let latestDate = synth.latestDate;
      let completeCount = synth.completeCount;
      for (const r of extra) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        rows.push(r);
        if (r.completed) completeCount++;
        if (r.date) {
          years.add(r.date.slice(0, 4));
          latestDate = pickLaterIsoDate(latestDate, r.date);
        }
      }
      result.push({
        ...synth,
        rows,
        completeCount,
        uniqueEpisodeCount: countUniqueCompletedEpisodes(rows, {
          excludeMoviesAndSpecials: true,
          groupTitle: synth.title,
        }).count,
        years,
        latestDate,
      });
      continue;
    }

    const extra = extraRowsByParentId.get(g.id);
    if (!extra?.length) {
      result.push(g);
      continue;
    }
    const seen = new Set(g.rows.map((r) => r.id));
    const rows = [...g.rows];
    const years = new Set(g.years);
    let latestDate = g.latestDate;
    let completeCount = g.completeCount;
    for (const r of extra) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      rows.push(r);
      if (r.completed) completeCount++;
      if (r.date) {
        years.add(r.date.slice(0, 4));
        latestDate = pickLaterIsoDate(latestDate, r.date);
      }
    }
    result.push({
      ...g,
      rows,
      completeCount,
      uniqueEpisodeCount: countUniqueCompletedEpisodes(rows, {
        excludeMoviesAndSpecials: true,
        groupTitle: g.title,
      }).count,
      years,
      latestDate,
    });
  }

  return result;
}

const WESTERN_ANIMATION_MOVIE_RE =
  /^(?:snow white(?: and the seven dwarfs)?|branca de neve(?: e os sete an[oõ]es)?|frozen|cars|carros|toy story|finding nemo|procurando nemo|finding dory|procurando dory|the lion king|o rei le[aã]o|aladdin|mulan|tangled|enrolados|moana|encanto|zootopia|inside out|divertida mente|up(?:\s+altas aventuras)?|wall[-\s]?e|ratatouille|brave|valente|coco|viva\s*-?\s*a vida [eé] uma festa|soul|luca|turning red|red:\s*crescer [eé] uma fera|elemental|elementos|monsters,?\s*inc\.?|monstros s\.?a\.?|monsters university|universidade monstros|the incredibles|os incr[ií]veis|a bug'?s life|vida de inseto|onward|dois irm[aã]os|lightyear|raya and the last dragon|raya e o [uú]ltimo drag[aã]o|big hero 6|operação big hero|wreck-it ralph|detona ralph|ralph breaks the internet|beauty and the beast|a bela e a fera|cinderella|cinderela|sleeping beauty|a bela adormecida|the little mermaid|a pequena sereia|pocahontas|hercules|h[eé]rcules|tarzan|lilo\s*(?:&|and|e)\s*stitch|peter pan|bambi|dumbo|pinocchio|pin[oó]quio|fantasia|robin hood|the aristocats|aristogatas|the jungle book|mogli|101 dalmatians|101 d[aá]lmatas|the hunchback of notre dame|the emperor'?s new groove|a nova onda do imperador|atlantis:\s*the lost empire|treasure planet|planeta do tesouro|brother bear|irm[aã]o urso|bolt|the princess and the frog|a princesa e o sapo|wish|strange world|mundo estranho|shrek|madagascar|kung fu panda|how to train your dragon|como treinar o seu drag[aã]o|despicable me|meu malvado favorito|minions|the secret life of pets|sing|ice age|a era do gelo|rio|spider-man:\s*(?:into|across|beyond) the spider-verse|puss in boots|gato de botas|megamind|megamente|trolls|the boss baby|o poderoso chefinho|hotel transylvania|hotel transilv[aâ]nia|the lego movie|uma aventura lego|wallace\s*(?:&|and)\s*gromit|chicken run|a fuga das galinhas)(?:\s*[:\-–]\s*.+)?(?:\s*\d+)?(?:\s*\(\d{4}\))?$/i;

export function isKnownWesternAnimationTitle(rawTitle?: string | null): boolean {
  const clean = String(rawTitle || '')
    .replace(/\s*\(\d{4}\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;
  return WESTERN_ANIMATION_MOVIE_RE.test(clean);
}

function hasStrongSeriesEvidence(group: AnimeSeriesGroup): boolean {
  if (parseStagedMediaTitle(group.title).isEpisodeLike) return true;
  if (
    group.rows.some(
      (r) =>
        (r.series && parseStagedMediaTitle(r.series).isEpisodeLike) ||
        (r.title && parseStagedMediaTitle(r.title).isEpisodeLike),
    )
  ) {
    return true;
  }
  const seriesRows = group.rows.filter((r) => r.media_kind === 'series');
  if (seriesRows.length === 0) return false;
  if (seriesRows.some((r) => (r.season ?? 0) > 1 || (r.episode ?? 0) > 1)) return true;
  const distinctEpTitles = new Set(
    seriesRows
      .map((r) => (r.title || '').trim().toLowerCase())
      .filter((t) => t && t !== 'filme' && t !== 'movie' && t !== 'episódio' && t !== 'episode'),
  );
  return distinctEpTitles.size >= 2;
}

export function isMovieWatchGroup(group: AnimeSeriesGroup): boolean {
  if (hasStrongSeriesEvidence(group)) return false;
  if (group.rows.some((r) => r.media_kind === 'movie')) return true;
  if (
    /^(jf-movie:|jf-csv-movie:|px-movie:|px-csv-movie:|nf-movie:|pv-movie:|dp-movie:|max-movie:|lb-movie:)/.test(group.id)
  ) {
    return true;
  }
  return (
    group.rows.length > 0 &&
    group.rows.every((r) => {
      const t = (r.title || '').trim().toLowerCase();
      return t === 'filme' || t === 'movie';
    })
  );
}

export function isAnimeByTmdbMetadata(
  tmdb?: {
    genres?: string[];
    genreIds?: number[];
    originalLanguage?: string | null;
    originCountries?: string[];
    unmatched?: boolean;
  } | null,
): boolean {
  if (!tmdb || tmdb.unmatched) return false;
  const genres = Array.isArray(tmdb.genres) ? tmdb.genres : [];
  const genreIds = Array.isArray(tmdb.genreIds) ? tmdb.genreIds : [];
  const hasAnimationGenre =
    genreIds.includes(16) ||
    genres.some((g) => {
      const norm = normalizeSearchText(String(g || ''));
      return /\b(?:animation|animacao|anime|animated|desenho animado)\b/.test(norm);
    });
  if (!hasAnimationGenre) return false;
  const lang = String(tmdb.originalLanguage || '').trim().toLowerCase();
  if (lang === 'ja' || lang === 'zh') return true;
  const countries = Array.isArray(tmdb.originCountries) ? tmdb.originCountries : [];
  return countries.some((c) => {
    const up = String(c || '').trim().toUpperCase();
    return up === 'JP' || up === 'CN' || up === 'TW';
  });
}

export function buildNonAnimeSeriesParentKeys(
  groups: AnimeSeriesGroup[],
  animeEntries: LibraryEntry[],
  animeCoverCache: Record<string, AnimeCoverCacheItem> = {},
  aliases: Record<string, string> = {},
  categoryOverrides: Record<string, 'anime' | 'series' | 'movie'> = {},
  tmdbCoverCache: Record<
    string,
    {
      id?: number;
      mediaType?: string;
      title?: string | null;
      ptTitle?: string | null;
      originalTitle?: string | null;
      englishTitle?: string | null;
      genres?: string[];
      genreIds?: number[];
      originalLanguage?: string | null;
      originCountries?: string[];
      unmatched?: boolean;
    }
  > = {},
  manualMeta: Record<string, { tmdbId?: number; anilistId?: number }> = {},
): Set<string> {
  const keys = new Set<string>();
  for (const g of groups || []) {
    if (!g || isUnidentifiedWatchTitle(g.title) || isNonWorkNoiseTitle(g.title)) continue;
    if (categoryOverrides?.[g.id] === 'movie' || isMovieWatchGroup(g)) continue;
    const isLooseDash = extractLooseEpisodeDashCandidates(g.title).some(
      (c) => c.tightHyphen && c.isStrongSignal,
    );
    if (isLooseDash) continue;
    const kind = classifyWatchGroupKind(
      g,
      animeEntries,
      animeCoverCache,
      aliases,
      categoryOverrides,
      tmdbCoverCache,
      undefined,
      manualMeta,
    );
    if (kind === 'series') {
      const key = normalizeCrossPlatformTitleKey(stripTrailingLoosePunctuation(g.title));
      if (key && key.length >= 4) keys.add(key);
    }
  }
  return keys;
}

export function classifyWatchGroupKind(
  group: AnimeSeriesGroup,
  animeEntries: LibraryEntry[],
  animeCoverCache: Record<string, AnimeCoverCacheItem> = {},
  aliases: Record<string, string> = {},
  categoryOverrides: Record<string, 'anime' | 'series' | 'movie'> = {},
  tmdbCoverCache: Record<
    string,
    {
      id?: number;
      mediaType?: string;
      title?: string | null;
      ptTitle?: string | null;
      originalTitle?: string | null;
      englishTitle?: string | null;
      genres?: string[];
      genreIds?: number[];
      originalLanguage?: string | null;
      originCountries?: string[];
      unmatched?: boolean;
    }
  > = {},
  existingSeriesParentKeys?: Set<string>,
  manualMeta: Record<string, { tmdbId?: number; anilistId?: number }> = {},
): 'anime' | 'series' | 'movie' {
  const override = categoryOverrides?.[group.id];
  if (override === 'anime' || override === 'series' || override === 'movie') {
    return override;
  }

  // Known Western/Disney/Pixar/DreamWorks animated movies never belong in Animes
  // (e.g. when placed in a shared "Animes & Desenhos" folder or tagged generically).
  const isWesternAnimMovie = isKnownWesternAnimationTitle(group.title);
  if (isWesternAnimMovie) {
    const isSingleMovie = isMovieWatchGroup(group) || group.rows.every((r) => (r.episode ?? 1) === 1);
    return isSingleMovie ? 'movie' : 'series';
  }

  // Crunchyroll events (and legacy rows without provider) always stay in Animes
  if (group.rows.some((r) => !r.provider || r.provider === 'crunchyroll')) {
    return 'anime';
  }

  // Live-action adaptations (e.g. "ONE PIECE: A Série") always stay in Séries, never Animes
  if (NON_ANIME_LIVE_ACTION_RE.test(group.title)) {
    return 'series';
  }

  // Loose "<Episode>-<Series>" belonging to an existing non-anime series parent in the catalog
  // (e.g. "Honor of Kings: The Way of All Things-Secret Level") must never leak into Animes.
  if (existingSeriesParentKeys && existingSeriesParentKeys.size > 0 && /[-–—]/.test(group.title)) {
    const dashMatches = extractLooseEpisodeDashCandidates(group.title);
    for (const c of dashMatches) {
      if (!c.tightHyphen) continue;
      const key = normalizeCrossPlatformTitleKey(stripTrailingLoosePunctuation(c.showTitle));
      if (key && existingSeriesParentKeys.has(key)) {
        return 'series';
      }
    }
  }

  const strongSeries = hasStrongSeriesEvidence(group);
  const explicitKind = strongSeries
    ? 'series'
    : group.rows.find((r) => r.media_kind)?.media_kind;
  const isMovie = !strongSeries && (explicitKind === 'movie' || isMovieWatchGroup(group));
  const hasMultiSeasonEvidence = group.rows.some((r) => (r.season ?? 0) > 1);

  // Taxonomy mandate: Japanese animated feature films (format === 'MOVIE' or confirmed TMDB movie)
  // belong in Filmes, never Animes — unless multi-season series evidence overrides.
  const singleSeason = inferGroupSingleSeason(group.rows);
  const tmdbMeta = tmdbCoverCache?.[group.id];
  const altTmdbTitles = [
    tmdbMeta?.originalTitle,
    tmdbMeta?.englishTitle,
    tmdbMeta?.title,
    tmdbMeta?.ptTitle,
  ]
    .map((t) => String(t || '').trim())
    .filter((t) => t.length >= 2);
  let matchedEntry = findBestAnimeEntryForSeries(group.title, animeEntries, aliases, singleSeason);
  if (!matchedEntry && animeEntries.length > 0 && altTmdbTitles.length > 0 && !tmdbMeta?.unmatched) {
    for (const candidate of altTmdbTitles) {
      if (NON_ANIME_LIVE_ACTION_RE.test(candidate)) continue;
      // Direct native script equality (e.g. Japanese kanji/kana originalTitle from TMDB)
      if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(candidate)) {
        const nativeHit = animeEntries.find(
          (e) => String(e.media?.title?.native || '').trim() === candidate,
        );
        if (nativeHit) {
          matchedEntry = nativeHit;
          break;
        }
      }
      const hit = findBestAnimeEntryForSeries(candidate, animeEntries, aliases, singleSeason);
      if (hit) {
        matchedEntry = hit;
        break;
      }
    }
  }
  const manualAniListId = Number(manualMeta?.[group.id]?.anilistId || 0);
  if (!matchedEntry && manualAniListId > 0) {
    matchedEntry = animeEntries.find((e) => e.media?.id === manualAniListId || e.anilist_id === manualAniListId) || null;
  }
  const cached = animeCoverCache?.[group.id];
  const cachedCompatible = Boolean(
    cached &&
      !cached.unmatched &&
      cached.id &&
      isCompatibleCachedAnimeMatch(group.title, cached.title, aliases),
  );
  const isConfirmedTmdbMovie = Boolean(
    tmdbMeta && !tmdbMeta.unmatched && tmdbMeta.mediaType === 'movie' && !hasMultiSeasonEvidence,
  );

  if (
    (!strongSeries &&
      !hasMultiSeasonEvidence &&
      (matchedEntry?.media?.format === 'MOVIE' || (cachedCompatible && cached?.format === 'MOVIE'))) ||
    isConfirmedTmdbMovie
  ) {
    return 'movie';
  }

  // Keep anime series/OVA/ONA inside Animes even if synced from Jellyfin/Netflix/Prime/Disney+/Max
  if (matchedEntry || manualAniListId > 0) {
    return 'anime';
  }
  if (cachedCompatible) {
    return 'anime';
  }

  // Respect explicit 'anime' media_kind only when it isn't flagged as a movie
  if (explicitKind === 'anime' && !isMovie) {
    return 'anime';
  }

  // Classify Japanese/Chinese animation SERIES confirmed by TMDB inside Animes, never Séries.
  if (isAnimeByTmdbMetadata(tmdbMeta) && !isConfirmedTmdbMovie) {
    return 'anime';
  }
  if (tmdbMeta && !tmdbMeta.unmatched && tmdbMeta.mediaType === 'tv') {
    return 'series';
  }
  if (isConfirmedTmdbMovie) {
    return 'movie';
  }

  if (isMovie) {
    return 'movie';
  }

  return 'series';
}

/**
 * Shared effective status resolution for AniList anime entries across cards and dossiers:
 * - Promotes PLANNING with 0 < progress < pubTotal to CURRENT (e.g. Vinland Saga 6/24, Berserk 2/25).
 * - Demotes CURRENT with 0 progress to PLANNING (e.g. Rozen Maiden: Ouverture 0/12).
 * - Promotes non-unstarted entries to COMPLETED when FINISHED and progress >= pubTotal.
 */
export function resolveEffectiveAniListStatus(params: {
  entryStatus?: string | null;
  entryProgress?: number | null;
  effectiveProgress: number;
  pubTotal: number | null;
  mediaStatus?: string | null;
}): string {
  const rawStatus = params.entryStatus || '';
  const ep = Number.isFinite(params.effectiveProgress) ? params.effectiveProgress : 0;
  const entryProg = Number(params.entryProgress || 0);
  const pubTotal = params.pubTotal;
  if (rawStatus === 'PLANNING' && entryProg === 0) {
    return 'PLANNING';
  }
  if (
    rawStatus === 'COMPLETED' ||
    (params.mediaStatus === 'FINISHED' &&
      pubTotal !== null &&
      pubTotal > 0 &&
      ep >= pubTotal)
  ) {
    return 'COMPLETED';
  }
  if (rawStatus === 'PLANNING' && ep > 0 && (pubTotal === null || ep < pubTotal)) {
    return 'CURRENT';
  }
  if (rawStatus === 'CURRENT' && ep === 0) {
    return 'PLANNING';
  }
  return rawStatus;
}

/**
 * Infers which single season number an AniList entry represents (returns null if ambiguous/multi-season).
 * Used to avoid summing multi-season streaming rows (e.g. Slime S1+S2+S3 = 46) against S1 total (24).
 */
export function inferAniListEntryTargetSeason(media?: Partial<AniListMedia> | null): number | null {
  if (!media) return null;
  const combined = [
    media.title?.english,
    media.title?.romaji,
    ...(media.synonyms || []),
  ]
    .filter(Boolean)
    .join(' | ');
  const m = combined.match(/\b(?:season\s*(\d+)|(\d+)(?:nd|rd|th)\s+season|s(\d+))\b/i);
  if (m) {
    const n = Number(m[1] || m[2] || m[3]);
    if (Number.isInteger(n) && n >= 1 && n <= 30) return n;
  }
  if (/\b(?:ii|2nd)\b/i.test(combined)) return 2;
  if (/\b(?:iii|3rd)\b/i.test(combined)) return 3;
  if (/\b(?:iv|4th)\b/i.test(combined)) return 4;
  return 1;
}

/**
 * Counts unique completed streaming episodes linked to a single AniList entry without inflating
 * season 1 totals (e.g. Tensei Shitara Slime Datta Ken 46/24, Tsurune 6/18 vs 0/12).
 */
export function countStreamingEpisodesForAniListEntry(params: {
  entry: LibraryEntry;
  groups: AnimeSeriesGroup[];
  groupTitle?: string | null;
}): { count: number; rows: WatchEvent[]; seasonScoped: boolean } {
  const { entry, groups, groupTitle } = params;
  if (!groups.length) return { count: 0, rows: [], seasonScoped: false };
  const allRows = groups.flatMap((g) => g.rows);
  const pubTotal = publishedAnimeCount(entry.media);
  const distinctSeasons = new Set<number>();
  for (const r of allRows) {
    if (r.season != null && Number.isFinite(Number(r.season)) && Number(r.season) >= 1) {
      distinctSeasons.add(Math.trunc(Number(r.season)));
    }
  }
  const hasMultipleSeasons = distinctSeasons.size > 1;
  let scopedRows = allRows;
  let seasonScoped = false;
  if (hasMultipleSeasons && pubTotal !== null && pubTotal > 0 && entry.media.format !== 'MOVIE') {
    const targetSeason = inferAniListEntryTargetSeason(entry.media);
    if (targetSeason !== null && distinctSeasons.has(targetSeason)) {
      const filtered = allRows.filter((r) => Number(r.season) === targetSeason);
      if (filtered.length > 0) {
        scopedRows = filtered;
        seasonScoped = true;
      }
    }
  }
  const counted = countUniqueCompletedEpisodes(scopedRows, {
    excludeMoviesAndSpecials: true,
    groupTitle: groupTitle ?? groups[0]?.title ?? null,
  }).count;
  return { count: counted, rows: scopedRows, seasonScoped };
}

export function aggregateWatchGroupMeta(group: AnimeSeriesGroup): {
  genres: string[];
  overview: string | null;
  year: number | null;
  communityRating: number | null;
  officialRating: string | null;
  libraryName: string | null;
  totalDurationMs: number;
  providers: string[];
} {
  const genresSet = new Set<string>();
  let overview: string | null = null;
  let year: number | null = null;
  let communityRating: number | null = null;
  let officialRating: string | null = null;
  let libraryName: string | null = null;
  let totalDurationMs = 0;
  const providerSet = new Set<string>();

  for (const r of group.rows) {
    providerSet.add((r.provider || 'crunchyroll').trim().toLowerCase());
    if (Array.isArray(r.genres)) {
      for (const g of r.genres) {
        const clean = String(g || '').trim();
        if (clean) genresSet.add(clean);
      }
    }
    if (!overview && typeof r.overview === 'string' && r.overview.trim()) {
      overview = r.overview.trim();
    }
    if (year === null && r.production_year != null && Number.isInteger(r.production_year)) {
      year = r.production_year;
    }
    if (communityRating === null && r.community_rating != null && Number.isFinite(r.community_rating)) {
      communityRating = r.community_rating;
    }
    if (!officialRating && typeof r.official_rating === 'string' && r.official_rating.trim()) {
      officialRating = r.official_rating.trim();
    }
    if (!libraryName && typeof r.jellyfin_library === 'string' && r.jellyfin_library.trim()) {
      libraryName = r.jellyfin_library.trim();
    }
    if (typeof r.duration_ms === 'number' && Number.isFinite(r.duration_ms) && r.duration_ms > 0) {
      totalDurationMs += r.duration_ms;
    }
  }

  if (year === null) {
    const titleYear = group.title.match(/\((\d{4})\)\s*$/);
    if (titleYear) {
      const parsed = Number(titleYear[1]);
      if (parsed >= 1900 && parsed <= 2100) year = parsed;
    }
  }

  return {
    genres: [...genresSet],
    overview,
    year,
    communityRating,
    officialRating,
    libraryName,
    totalDurationMs,
    providers: [...providerSet],
  };
}

function isRealCrunchyrollId(raw?: string | null): boolean {
  return Boolean(raw && /^[A-Z0-9]{8,16}$/.test(raw.trim()));
}

export function buildCrunchyrollSearchUrl(query?: string | null): string | null {
  const clean = stripAnimeEditionSuffix(String(query || '')).trim();
  if (!clean || isUnidentifiedWatchTitle(clean)) {
    return 'https://www.crunchyroll.com/pt-br/discover';
  }
  return `https://www.crunchyroll.com/pt-br/search?q=${encodeURIComponent(clean)}`;
}

export function extractJellyfinBaseUrl(
  rows: WatchEvent[] = [],
  configuredServerUrl?: string | null,
): string | null {
  for (const r of rows) {
    if (r.provider === 'jellyfin' && isSafeHttpUrl(r.thumbnail)) {
      const idx = r.thumbnail!.indexOf('/Items/');
      if (idx > 0) {
        const base = r.thumbnail!.slice(0, idx).replace(/\/+$/, '');
        if (isSafeHttpUrl(base)) return base;
      }
    }
  }
  if (configuredServerUrl) {
    const trimmed = configuredServerUrl.trim().replace(/\/+$/, '');
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    if (isSafeHttpUrl(withProto)) return withProto;
  }
  return null;
}

export function buildJellyfinItemUrl(baseUrl: string, rawItemId?: string | null): string | null {
  if (!isSafeHttpUrl(baseUrl) || !rawItemId) return null;
  const cleanId = rawItemId
    .replace(/^jf-(?:series|movie):/, '')
    .replace(/^jf:/, '')
    .trim();
  if (!cleanId || cleanId.startsWith('jf-csv')) return null;
  const url = `${baseUrl.replace(/\/+$/, '')}/web/#/details?id=${encodeURIComponent(cleanId)}`;
  return isSafeHttpUrl(url) ? url : null;
}

export function buildJellyfinSearchUrl(baseUrl: string, query?: string | null): string | null {
  if (!isSafeHttpUrl(baseUrl)) return null;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const clean = stripAnimeEditionSuffix(String(query || '')).trim();
  if (!clean || isUnidentifiedWatchTitle(clean)) {
    return `${cleanBase}/web/#/home.html`;
  }
  const url = `${cleanBase}/web/#/search.html?query=${encodeURIComponent(clean)}`;
  return isSafeHttpUrl(url) ? url : null;
}

export function buildPlexSearchUrl(baseUrl?: string | null, query?: string | null): string | null {
  const cleanBase =
    baseUrl && isSafeHttpUrl(baseUrl) ? baseUrl.replace(/\/+$/, '') : '';
  const clean = stripAnimeEditionSuffix(String(query || '')).trim();
  const root = cleanBase ? `${cleanBase}/web/index.html#!` : 'https://app.plex.tv/desktop/#!';
  if (!clean || isUnidentifiedWatchTitle(clean)) {
    return `${root}/`;
  }
  const url = `${root}/search?query=${encodeURIComponent(clean)}`;
  return isSafeHttpUrl(url) ? url : null;
}

export function buildPlexItemUrl(
  baseUrl?: string | null,
  machineIdentifier?: string | null,
  rawItemId?: string | null,
): string | null {
  if (!rawItemId) return null;
  const cleanId = rawItemId
    .replace(/^px-(?:series|movie):/, '')
    .replace(/^px:/, '')
    .trim();
  if (!cleanId || !/^\d+$/.test(cleanId)) return null;
  const metaPath = `/library/metadata/${cleanId}`;
  const machine = String(machineIdentifier || '').trim();
  if (machine && /^[\w-]{6,100}$/.test(machine)) {
    const url = `https://app.plex.tv/desktop/#!/server/${encodeURIComponent(machine)}/details?key=${encodeURIComponent(metaPath)}`;
    return isSafeHttpUrl(url) ? url : null;
  }
  if (baseUrl && isSafeHttpUrl(baseUrl)) {
    const url = `${baseUrl.replace(/\/+$/, '')}/web/index.html#!/details?key=${encodeURIComponent(metaPath)}`;
    return isSafeHttpUrl(url) ? url : null;
  }
  return null;
}

export type WatchLinkProvider =
  | 'crunchyroll'
  | 'jellyfin'
  | 'plex'
  | 'netflix'
  | 'primevideo'
  | 'disneyplus'
  | 'max'
  | 'letterboxd';

export interface WatchLinkItem {
  provider: WatchLinkProvider;
  label: string;
  shortLabel?: string;
  url: string;
  direct: boolean;
}

export function buildStreamingProviderSearchUrl(
  provider: WatchLinkProvider,
  query?: string | null,
): string | null {
  const clean = stripMovieEditionNoise(stripAnimeEditionSuffix(String(query || ''))).trim();
  if (!clean || isUnidentifiedWatchTitle(clean)) {
    if (provider === 'netflix') return 'https://www.netflix.com/browse';
    if (provider === 'primevideo') return 'https://www.primevideo.com/';
    if (provider === 'disneyplus') return 'https://www.disneyplus.com/home';
    if (provider === 'max') return 'https://play.max.com/';
    if (provider === 'plex') return 'https://app.plex.tv/desktop/#!/';
    if (provider === 'letterboxd') return 'https://letterboxd.com/';
    return buildCrunchyrollSearchUrl(query);
  }
  const q = encodeURIComponent(clean);
  if (provider === 'netflix') return `https://www.netflix.com/search?q=${q}`;
  if (provider === 'primevideo') return `https://www.primevideo.com/search?phrase=${q}`;
  if (provider === 'disneyplus') return `https://www.disneyplus.com/search/${q}`;
  if (provider === 'max') return `https://play.max.com/search?q=${q}`;
  if (provider === 'plex') return buildPlexSearchUrl(null, clean);
  if (provider === 'letterboxd') return `https://letterboxd.com/search/${q}/`;
  return buildCrunchyrollSearchUrl(clean);
}

const STREAMING_ACTION_LABEL: Record<WatchLinkProvider, string> = {
  crunchyroll: 'Assistir na Crunchyroll',
  jellyfin: 'Assistir no Jellyfin',
  plex: 'Assistir no Plex',
  netflix: 'Assistir na Netflix',
  primevideo: 'Assistir no Prime Video',
  disneyplus: 'Assistir no Disney+',
  max: 'Assistir na Max',
  letterboxd: 'Ver no Letterboxd',
};

const EXTERNAL_STREAMING_PROVIDERS: WatchLinkProvider[] = [
  'netflix',
  'primevideo',
  'disneyplus',
  'max',
];

function isCrunchyrollRow(row: WatchEvent): boolean {
  const raw = (row.provider || '').trim().toLowerCase();
  if (raw === 'crunchyroll') return true;
  if (raw) return false;
  if (row.media_kind === 'series' || row.media_kind === 'movie') return false;
  const nonCrPrefixRe = /^(?:jf|jellyfin|plex|netflix|prime|primevideo|disney|disneyplus|max|hbo|letterboxd|manual|tmdb)(?:[:_-]|$)/i;
  if (nonCrPrefixRe.test(String(row.id || '')) || nonCrPrefixRe.test(String(row.series_id || ''))) {
    return false;
  }
  return true;
}

export function buildWatchEpisodeLinks(
  row: WatchEvent,
  seriesTitle?: string | null,
  jellyfinServerUrl?: string | null,
  plexServerUrl?: string | null,
): WatchLinkItem[] {
  const links: WatchLinkItem[] = [];
  const rawProvider = String(row.provider || 'crunchyroll');
  const isJf = rawProvider === 'jellyfin';
  const isPx = rawProvider === 'plex';

  if (
    rawProvider === 'netflix' ||
    rawProvider === 'primevideo' ||
    rawProvider === 'disneyplus' ||
    rawProvider === 'max'
  ) {
    const explicit = isSafeHttpUrl(row.episode_url) ? row.episode_url! : null;
    const baseTitle = !isUnidentifiedWatchTitle(seriesTitle) ? seriesTitle : row.series;
    const searchUrl = buildStreamingProviderSearchUrl(rawProvider, baseTitle || row.title);
    const finalUrl = explicit || searchUrl;
    if (finalUrl && isSafeHttpUrl(finalUrl)) {
      links.push({
        provider: rawProvider,
        label: STREAMING_ACTION_LABEL[rawProvider],
        url: finalUrl,
        direct: Boolean(explicit),
      });
    }
    return links;
  }

  if (rawProvider === 'letterboxd') {
    const explicit = isSafeHttpUrl(row.episode_url) ? row.episode_url! : null;
    if (explicit) {
      links.push({
        provider: 'letterboxd',
        label: 'Ver no Letterboxd',
        url: explicit,
        direct: true,
      });
    }
    return links;
  }

  const rawEpId = row.episode_id != null ? String(row.episode_id) : null;

  if (isPx) {
    const explicit = isSafeHttpUrl(row.episode_url) ? row.episode_url! : null;
    const directUrl = explicit || buildPlexItemUrl(plexServerUrl, null, rawEpId || row.id);
    const searchQ = [
      !isUnidentifiedWatchTitle(seriesTitle) ? seriesTitle : row.series,
      row.season != null && row.episode != null ? `S${row.season}E${row.episode}` : row.title,
    ]
      .filter((x) => x && !isUnidentifiedWatchTitle(x))
      .join(' ');
    const fallbackUrl = buildPlexSearchUrl(plexServerUrl, searchQ || row.title || seriesTitle);
    const finalUrl = directUrl || fallbackUrl;
    if (finalUrl && isSafeHttpUrl(finalUrl)) {
      links.push({
        provider: 'plex',
        label: directUrl ? 'Assistir no Plex' : 'Buscar no Plex',
        url: finalUrl,
        direct: Boolean(directUrl),
      });
    }
    return links;
  }

  if (isJf) {
    const base = extractJellyfinBaseUrl([row], jellyfinServerUrl);
    const explicit = isSafeHttpUrl(row.episode_url) ? row.episode_url! : null;
    if (explicit || base) {
      const directUrl = explicit || (base ? buildJellyfinItemUrl(base, rawEpId || row.id) : null);
      const searchQ = [
        !isUnidentifiedWatchTitle(seriesTitle) ? seriesTitle : row.series,
        row.season != null && row.episode != null ? `S${row.season}E${row.episode}` : row.title,
      ]
        .filter((x) => x && !isUnidentifiedWatchTitle(x))
        .join(' ');
      const fallbackUrl = base ? buildJellyfinSearchUrl(base, searchQ || row.title || seriesTitle) : null;
      const finalUrl = directUrl || fallbackUrl;
      if (finalUrl && isSafeHttpUrl(finalUrl)) {
        links.push({
          provider: 'jellyfin',
          label: directUrl ? 'Assistir no Jellyfin' : 'Buscar no Jellyfin',
          url: finalUrl,
          direct: Boolean(directUrl),
        });
      }
    }
    return links;
  }

  const explicit = isSafeHttpUrl(row.episode_url) ? row.episode_url! : null;
  const directCr =
    explicit ||
    (isRealCrunchyrollId(rawEpId)
      ? `https://www.crunchyroll.com/pt-br/watch/${encodeURIComponent(rawEpId!.trim())}`
      : isRealCrunchyrollId(row.id)
        ? `https://www.crunchyroll.com/pt-br/watch/${encodeURIComponent(row.id.trim())}`
        : null);

  if (directCr && isSafeHttpUrl(directCr)) {
    links.push({
      provider: 'crunchyroll',
      label: 'Assistir no CR',
      url: directCr,
      direct: true,
    });
  } else {
    const baseTitle = !isUnidentifiedWatchTitle(seriesTitle) ? seriesTitle : row.series;
    const epTag = row.episode != null ? `Episódio ${row.episode}` : row.title || '';
    const searchQuery = [
      baseTitle && !isUnidentifiedWatchTitle(baseTitle) ? baseTitle : '',
      epTag,
    ]
      .filter(Boolean)
      .join(' ');
    const searchUrl = buildCrunchyrollSearchUrl(searchQuery || row.title);
    if (searchUrl && isSafeHttpUrl(searchUrl)) {
      links.push({
        provider: 'crunchyroll',
        label: 'Buscar no CR',
        url: searchUrl,
        direct: false,
      });
    }
  }

  return links;
}

export function buildWatchGroupExternalLinks(params: {
  group: AnimeSeriesGroup;
  resolvedTitle?: string | null;
  jellyfinServerUrl?: string | null;
  plexServerUrl?: string | null;
  includeJellyfinSearchFallback?: boolean;
  includePlexSearchFallback?: boolean;
  includeLetterboxd?: boolean;
  excludeDefaultCrunchyroll?: boolean;
}): WatchLinkItem[] {
  const {
    group,
    resolvedTitle,
    jellyfinServerUrl,
    plexServerUrl,
    includeJellyfinSearchFallback,
    includePlexSearchFallback,
    includeLetterboxd = false,
    excludeDefaultCrunchyroll = false,
  } = params;
  const title = !isUnidentifiedWatchTitle(resolvedTitle)
    ? resolvedTitle!
    : !isUnidentifiedWatchTitle(group.title)
      ? group.title
      : '';
  const hasCr = excludeDefaultCrunchyroll
    ? group.rows.some((r) => (r.provider || '').trim().toLowerCase() === 'crunchyroll')
    : group.rows.some(isCrunchyrollRow);
  const hasJf = group.rows.some((r) => r.provider === 'jellyfin');
  const hasPx = group.rows.some((r) => r.provider === 'plex');
  const links: WatchLinkItem[] = [];

  if (hasCr) {
    const explicit = group.rows.find((r) => isCrunchyrollRow(r) && isSafeHttpUrl(r.series_url))
      ?.series_url;
    const rawCrSeriesId = group.rows.find((r) => isCrunchyrollRow(r) && isRealCrunchyrollId(r.series_id))
      ?.series_id || (isRealCrunchyrollId(group.id) ? group.id : null);
    const directUrl =
      explicit ||
      (rawCrSeriesId
        ? `https://www.crunchyroll.com/pt-br/series/${encodeURIComponent(rawCrSeriesId.trim())}`
        : null);
    const url = directUrl || buildCrunchyrollSearchUrl(title);
    if (url && isSafeHttpUrl(url)) {
      links.push({
        provider: 'crunchyroll',
        label: directUrl ? 'Assistir na Crunchyroll' : 'Buscar na Crunchyroll',
        url,
        direct: Boolean(directUrl),
      });
    }
  }

  const jfBase = extractJellyfinBaseUrl(group.rows, jellyfinServerUrl);
  const jfExplicit = hasJf
    ? group.rows.find((r) => r.provider === 'jellyfin' && isSafeHttpUrl(r.series_url))?.series_url
    : undefined;
  if (hasJf && (jfBase || jfExplicit)) {
    const jfRow = group.rows.find((r) => r.provider === 'jellyfin');
    const rawTarget = jfRow?.series_id || group.id;
    const directUrl = jfExplicit || (jfBase ? buildJellyfinItemUrl(jfBase, rawTarget) : null);
    const url = directUrl || (jfBase ? buildJellyfinSearchUrl(jfBase, title) : null);
    if (url && isSafeHttpUrl(url)) {
      links.push({
        provider: 'jellyfin',
        label: directUrl ? 'Assistir no Jellyfin' : 'Buscar no Jellyfin',
        url,
        direct: Boolean(directUrl),
      });
    }
  } else if (!hasJf && includeJellyfinSearchFallback && jfBase && title) {
    const url = buildJellyfinSearchUrl(jfBase, title);
    if (url && isSafeHttpUrl(url)) {
      links.push({
        provider: 'jellyfin',
        label: 'Buscar no Jellyfin',
        url,
        direct: false,
      });
    }
  }

  if (hasPx) {
    const explicit = group.rows.find((r) => r.provider === 'plex' && isSafeHttpUrl(r.series_url))
      ?.series_url;
    const pxRow = group.rows.find((r) => r.provider === 'plex');
    const rawTarget = pxRow?.series_id || group.id;
    const directUrl = explicit || buildPlexItemUrl(plexServerUrl, null, rawTarget);
    const url = directUrl || buildPlexSearchUrl(plexServerUrl, title);
    if (url && isSafeHttpUrl(url)) {
      links.push({
        provider: 'plex',
        label: directUrl ? 'Assistir no Plex' : 'Buscar no Plex',
        url,
        direct: Boolean(directUrl),
      });
    }
  } else if (!hasPx && includePlexSearchFallback && plexServerUrl && title) {
    const url = buildPlexSearchUrl(plexServerUrl, title);
    if (url && isSafeHttpUrl(url)) {
      links.push({
        provider: 'plex',
        label: 'Buscar no Plex',
        url,
        direct: false,
      });
    }
  }

  for (const sp of EXTERNAL_STREAMING_PROVIDERS) {
    const spRows = group.rows.filter((r) => r.provider === sp);
    if (!spRows.length) continue;
    const explicit = spRows.find((r) => isSafeHttpUrl(r.series_url))?.series_url;
    const url = explicit || buildStreamingProviderSearchUrl(sp, title);
    if (url && isSafeHttpUrl(url)) {
      links.push({
        provider: sp,
        label: STREAMING_ACTION_LABEL[sp],
        url,
        direct: Boolean(explicit),
      });
    }
  }

  if (includeLetterboxd) {
    const lbRows = group.rows.filter((r) => r.provider === 'letterboxd');
    if (lbRows.length > 0) {
      const explicit = lbRows.find((r) => isSafeHttpUrl(r.series_url))?.series_url;
      const url = explicit || buildStreamingProviderSearchUrl('letterboxd', title);
      if (url && isSafeHttpUrl(url)) {
        links.push({
          provider: 'letterboxd',
          label: STREAMING_ACTION_LABEL.letterboxd,
          url,
          direct: Boolean(explicit),
        });
      }
    }
  }

  const dedupedLinks: WatchLinkItem[] = [];
  const seenProviders = new Set<string>();
  for (const item of links) {
    if (!item?.url || !isSafeHttpUrl(item.url)) continue;
    if (item.provider === 'letterboxd' && !includeLetterboxd) continue;
    if (seenProviders.has(item.provider)) continue;
    seenProviders.add(item.provider);
    dedupedLinks.push(item);
  }
  dedupedLinks.sort((a, b) => providerPriorityRank(a.provider) - providerPriorityRank(b.provider));
  return dedupedLinks;
}

export function formatCompactWatchProviderLabel(provider?: string | null): string {
  const key = normalizeProviderKey(provider);
  if (key === 'crunchyroll') return 'CR';
  if (key === 'jellyfin') return 'Jellyfin';
  if (key === 'plex') return 'Plex';
  if (key === 'netflix') return 'Netflix';
  if (key === 'primevideo') return 'Prime';
  if (key === 'disneyplus') return 'Disney+';
  if (key === 'max') return 'Max';
  if (key === 'letterboxd') return 'Letterboxd';
  return formatWatchProviderLabel(key);
}

export interface ConsolidatedWatchEpisodeRow {
  key: string;
  bucket: 'tv' | 'special';
  displaySeason: number | null;
  displayEpisode: number | null;
  title: string | null;
  date: string | null;
  completed: boolean;
  metadata: boolean;
  providers: string[];
  rows: WatchEvent[];
  primaryRow: WatchEvent;
}

export function consolidateWatchEpisodeRows(
  rows: WatchEvent[],
  groupTitle?: string | null,
): ConsolidatedWatchEpisodeRow[] {
  if (!rows.length) return [];
  const seasonUniqueEpisodes = buildSeasonUniqueEpisodeCounts(rows);
  const ctx = { groupTitle, seasonUniqueEpisodes };

  interface Cluster {
    bucket: 'tv' | 'special';
    rows: WatchEvent[];
    providers: Set<string>;
    seasonEpKeys: Set<string>;
    titles: Set<string>;
  }

  const clusters: Cluster[] = [];

  for (const row of rows) {
    const bucket: 'tv' | 'special' = isStrongMovieOrSpecialWatchRow(row, ctx) ? 'special' : 'tv';
    const provider = normalizeProviderKey(row.provider);
    const season =
      row.season != null && Number.isFinite(Number(row.season)) && Number(row.season) >= 0
        ? Number(row.season)
        : null;
    const episode =
      row.episode != null && Number.isFinite(Number(row.episode)) && Number(row.episode) >= 0
        ? Number(row.episode)
        : null;
    const seasonEpKey = season !== null && episode !== null ? `${season}:${episode}` : null;
    const normTitle = normalizeCanonicalEpisodeTitle(row.title);

    // Match cross-provider duplicate episodes in the same bucket by:
    // (a) identical (season, episode), OR
    // (b) identical specific non-generic normalized title across DIFFERENT providers.
    let target =
      (seasonEpKey
        ? clusters.find((c) => c.bucket === bucket && c.seasonEpKeys.has(seasonEpKey))
        : undefined) ||
      (normTitle
        ? clusters.find(
            (c) =>
              c.bucket === bucket &&
              c.titles.has(normTitle) &&
              !c.providers.has(provider),
          )
        : undefined);

    if (!target) {
      target = {
        bucket,
        rows: [],
        providers: new Set<string>(),
        seasonEpKeys: new Set<string>(),
        titles: new Set<string>(),
      };
      clusters.push(target);
    }

    target.rows.push(row);
    target.providers.add(provider);
    if (seasonEpKey) target.seasonEpKeys.add(seasonEpKey);
    if (normTitle) target.titles.add(normTitle);
  }

  return clusters.map((cluster, idx) => {
    const sortedByCanonicalSeason = cluster.rows.slice().sort((a, b) => {
      const sa =
        a.season != null && Number.isFinite(Number(a.season)) && Number(a.season) > 0
          ? Number(a.season)
          : Number.MAX_SAFE_INTEGER;
      const sb =
        b.season != null && Number.isFinite(Number(b.season)) && Number(b.season) > 0
          ? Number(b.season)
          : Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      return providerPriorityRank(normalizeProviderKey(a.provider)) -
        providerPriorityRank(normalizeProviderKey(b.provider));
    });

    const canonicalRow = sortedByCanonicalSeason[0] || cluster.rows[0];
    const latestRow = cluster.rows.slice().sort(compareWatchEventsByDayAndEpisode)[0] || canonicalRow;
    const completed = cluster.rows.some((r) => r.completed === true);
    const metadata = cluster.rows.some((r) => Boolean(r.metadata));

    const displaySeason =
      canonicalRow.season != null &&
      Number.isFinite(Number(canonicalRow.season)) &&
      Number(canonicalRow.season) >= 0
        ? Number(canonicalRow.season)
        : null;
    const displayEpisode =
      canonicalRow.episode != null &&
      Number.isFinite(Number(canonicalRow.episode)) &&
      Number(canonicalRow.episode) >= 0
        ? Number(canonicalRow.episode)
        : null;

    const bestTitle =
      cluster.rows
        .map((r) => (r.title ? String(r.title).trim() : ''))
        .find((t) => normalizeCanonicalEpisodeTitle(t) !== null) ||
      cluster.rows.map((r) => (r.title ? String(r.title).trim() : '')).find(Boolean) ||
      null;

    const providers = [...cluster.providers].sort(
      (a, b) => providerPriorityRank(a) - providerPriorityRank(b),
    );

    const primaryRow: WatchEvent = {
      ...canonicalRow,
      date: latestRow.date ?? canonicalRow.date,
      completed,
      metadata,
      title: bestTitle ?? canonicalRow.title,
    };

    const key =
      cluster.rows.length === 1
        ? String(cluster.rows[0].id)
        : `merged:${cluster.bucket}:${displaySeason ?? 'x'}:${displayEpisode ?? 'x'}:${idx}:${cluster.rows[0].id}`;

    return {
      key,
      bucket: cluster.bucket,
      displaySeason,
      displayEpisode,
      title: bestTitle,
      date: latestRow.date ?? null,
      completed,
      metadata,
      providers,
      rows: cluster.rows,
      primaryRow,
    };
  });
}

export function classifyWatchGroupSeasons(
  rows: WatchEvent[],
  groupTitle?: string | null,
): { realSeasons: number[]; specialCount: number } {
  const consolidated = consolidateWatchEpisodeRows(rows, groupTitle);
  const seasonSet = new Set<number>();
  let specialCount = 0;
  for (const item of consolidated) {
    if (item.bucket === 'special') {
      specialCount += 1;
    } else if (item.displaySeason !== null && item.displaySeason >= 0) {
      seasonSet.add(item.displaySeason);
    }
  }
  return {
    realSeasons: [...seasonSet].sort((a, b) => a - b),
    specialCount,
  };
}

export interface SeasonWatchLinkGroup {
  season: number;
  key: string;
  label: string;
  isSpecial: boolean;
  links: WatchLinkItem[];
}

export function buildAnimeSeasonWatchLinks(params: {
  group: AnimeSeriesGroup;
  resolvedTitle?: string | null;
  jellyfinServerUrl?: string | null;
  plexServerUrl?: string | null;
}): SeasonWatchLinkGroup[] {
  const { group, resolvedTitle, jellyfinServerUrl, plexServerUrl } = params;
  const title = !isUnidentifiedWatchTitle(resolvedTitle)
    ? resolvedTitle!
    : !isUnidentifiedWatchTitle(group.title)
      ? group.title
      : '';

  const consolidated = consolidateWatchEpisodeRows(group.rows, title);
  const bySeason = new Map<number, WatchEvent[]>();
  const specialRows: WatchEvent[] = [];

  for (const entry of consolidated) {
    if (entry.bucket === 'special') {
      specialRows.push(...entry.rows);
    } else if (entry.displaySeason !== null && entry.displaySeason >= 0) {
      const arr = bySeason.get(entry.displaySeason) ?? [];
      arr.push(...entry.rows);
      bySeason.set(entry.displaySeason, arr);
    }
  }

  const jfBase = extractJellyfinBaseUrl(group.rows, jellyfinServerUrl);

  const buildLinksForRows = (
    sRows: WatchEvent[],
    seasonNum: number,
    isSpecial: boolean,
  ): WatchLinkItem[] => {
    const links: WatchLinkItem[] = [];
    const hasCr = sRows.some(isCrunchyrollRow);
    const hasJf = sRows.some((r) => r.provider === 'jellyfin');
    const seasonTag = isSpecial ? 'Especiais' : `T${seasonNum}`;

    if (hasCr) {
      const explicit = sRows.find((r) => isCrunchyrollRow(r) && isSafeHttpUrl(r.series_url))?.series_url;
      const realSeriesId =
        sRows.find((r) => isCrunchyrollRow(r) && isRealCrunchyrollId(r.series_id))?.series_id ||
        (isRealCrunchyrollId(group.id) ? group.id : null);
      const directUrl =
        explicit ||
        (realSeriesId
          ? `https://www.crunchyroll.com/pt-br/series/${encodeURIComponent(realSeriesId.trim())}`
          : null);
      const searchQ = title
        ? isSpecial
          ? title
          : seasonNum > 1
            ? `${title} Season ${seasonNum}`
            : title
        : '';
      const url = directUrl || buildCrunchyrollSearchUrl(searchQ);
      if (url && isSafeHttpUrl(url)) {
        links.push({
          provider: 'crunchyroll',
          label: isSpecial ? 'Assistir Especiais (CR)' : `Assistir T${seasonNum} (CR)`,
          shortLabel: 'CR',
          url,
          direct: Boolean(directUrl),
        });
      }
    }

    if (hasJf && jfBase) {
      const seasonId = sRows.find((r) => r.provider === 'jellyfin' && r.season_id)?.season_id;
      const seriesId = sRows.find((r) => r.provider === 'jellyfin' && r.series_id)?.series_id || group.id;
      const directUrl =
        buildJellyfinItemUrl(jfBase, seasonId) || buildJellyfinItemUrl(jfBase, seriesId);
      const searchQ = title ? (isSpecial ? title : `${title} S${seasonNum}`) : '';
      const url = directUrl || buildJellyfinSearchUrl(jfBase, searchQ || title);
      if (url && isSafeHttpUrl(url)) {
        links.push({
          provider: 'jellyfin',
          label: directUrl ? `Assistir ${seasonTag} (Jellyfin)` : `Buscar ${seasonTag} (Jellyfin)`,
          shortLabel: 'Jellyfin',
          url,
          direct: Boolean(directUrl),
        });
      }
    }

    if (sRows.some((r) => r.provider === 'plex')) {
      const pxRow = sRows.find((r) => r.provider === 'plex');
      const explicit = sRows.find((r) => r.provider === 'plex' && isSafeHttpUrl(r.series_url))?.series_url;
      const seasonId = pxRow?.season_id;
      const seriesId = pxRow?.series_id || group.id;
      const directUrl =
        buildPlexItemUrl(plexServerUrl, null, seasonId) ||
        explicit ||
        buildPlexItemUrl(plexServerUrl, null, seriesId);
      const searchQ = title ? (isSpecial ? title : `${title} S${seasonNum}`) : '';
      const url = directUrl || buildPlexSearchUrl(plexServerUrl, searchQ || title);
      if (url && isSafeHttpUrl(url)) {
        links.push({
          provider: 'plex',
          label: directUrl ? `Assistir ${seasonTag} (Plex)` : `Buscar ${seasonTag} (Plex)`,
          shortLabel: 'Plex',
          url,
          direct: Boolean(directUrl),
        });
      }
    }

    for (const sp of EXTERNAL_STREAMING_PROVIDERS) {
      if (!sRows.some((r) => r.provider === sp)) continue;
      const url = buildStreamingProviderSearchUrl(sp, title);
      if (url && isSafeHttpUrl(url)) {
        links.push({
          provider: sp,
          label: `${seasonTag} (${formatWatchProviderLabel(sp)})`,
          shortLabel: formatCompactWatchProviderLabel(sp),
          url,
          direct: false,
        });
      }
    }

    links.sort((a, b) => providerPriorityRank(a.provider) - providerPriorityRank(b.provider));
    return links;
  };

  const result: SeasonWatchLinkGroup[] = [];
  const seasons = [...bySeason.keys()].sort((a, b) => a - b);
  for (const seasonNum of seasons) {
    const sRows = bySeason.get(seasonNum) || [];
    const links = buildLinksForRows(sRows, seasonNum, false);
    if (links.length > 0) {
      result.push({
        season: seasonNum,
        key: `T${seasonNum}`,
        label: `T${seasonNum}`,
        isSpecial: false,
        links,
      });
    }
  }

  if (specialRows.length > 0) {
    const links = buildLinksForRows(specialRows, 0, true);
    if (links.length > 0) {
      result.push({
        season: 0,
        key: 'specials',
        label: 'Filmes / Especiais',
        isSpecial: true,
        links,
      });
    }
  }

  return result;
}

function detectStreamingProviderFromUrl(url: string): WatchLinkProvider | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'crunchyroll.com' || host.endsWith('.crunchyroll.com')) return 'crunchyroll';
    if (host === 'netflix.com' || host.endsWith('.netflix.com')) return 'netflix';
    if (host === 'primevideo.com' || host.endsWith('.primevideo.com')) return 'primevideo';
    if (host === 'disneyplus.com' || host.endsWith('.disneyplus.com')) return 'disneyplus';
    if (
      host === 'max.com' ||
      host.endsWith('.max.com') ||
      host === 'hbomax.com' ||
      host.endsWith('.hbomax.com')
    ) {
      return 'max';
    }
    return null;
  } catch {
    return null;
  }
}

export function extractConfirmedStreamingLinksFromAniList(
  externalLinks?: AniListMedia['externalLinks'],
): WatchLinkItem[] {
  if (!Array.isArray(externalLinks) || !externalLinks.length) return [];
  const out: WatchLinkItem[] = [];
  const seen = new Set<WatchLinkProvider>();
  for (const link of externalLinks) {
    const rawUrl = link?.url?.trim();
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) continue;
    const provider = detectStreamingProviderFromUrl(rawUrl);
    if (!provider || seen.has(provider)) continue;
    seen.add(provider);
    out.push({
      provider,
      label: STREAMING_ACTION_LABEL[provider],
      url: rawUrl,
      direct: true,
    });
  }
  return out;
}

export interface JellyfinCatalogItemRef {
  id: string;
  name: string;
  type: 'Movie' | 'Series';
  year: number | null;
}

function normalizeCatalogTitle(raw: string): string {
  return stripAnimeEditionSuffix(String(raw || ''))
    .replace(/\s*\(\s*(?:19|20)\d{2}\s*\)\s*$/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[:\-–—_.'’"!?/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findJellyfinCatalogMatch(
  titles: Array<string | null | undefined>,
  year: number | null | undefined,
  catalog: JellyfinCatalogItemRef[] = [],
  preferredType?: 'Movie' | 'Series' | null,
): JellyfinCatalogItemRef | null {
  if (!catalog.length) return null;
  const normTitles = [...new Set(titles.map((t) => normalizeCatalogTitle(String(t || ''))).filter((t) => t.length >= 2))];
  if (!normTitles.length) return null;

  const targetYear =
    typeof year === 'number' && Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null;

  let best: { item: JellyfinCatalogItemRef; score: number } | null = null;
  for (const item of catalog) {
    const itemNorm = normalizeCatalogTitle(item.name);
    if (!itemNorm || !normTitles.includes(itemNorm)) continue;

    if (targetYear !== null && item.year !== null && Math.abs(targetYear - item.year) >= 3) {
      continue;
    }

    let score = 100;
    if (preferredType && item.type === preferredType) score += 20;
    if (targetYear !== null && item.year !== null) {
      const diff = Math.abs(targetYear - item.year);
      if (diff === 0) score += 30;
      else if (diff === 1) score += 15;
    }

    if (!best || score > best.score) {
      best = { item, score };
    }
  }
  return best?.item ?? null;
}

const SEASON_SERIES_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA']);

export function extractBaseFranchiseTitleKey(rawTitle: string): string | null {
  const cleaned = stripAnimeEditionSuffix(String(rawTitle || ''))
    .replace(/[Ψψ]/g, 'psi')
    .replace(/×/g, 'x')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!cleaned) return null;

  const stripped = cleaned
    .replace(
      /\s*(?:[:\-–—]\s*)?(?:the\s+)?final\s+season(?:\s*(?:part|parte|cour)\s*\d+)?$/i,
      '',
    )
    .replace(/\s*(?:[:\-–—]\s*)?(?:season|temporada|part|parte|cour)\s*\d+$/i, '')
    .replace(/\s*(?:[:\-–—]\s*)?\d+(?:st|nd|rd|th)\s+season$/i, '')
    .replace(/\s*(?:[:\-–—]\s*)?s\d{1,2}$/i, '')
    .replace(/\s+(?:ii|iii|iv|v|vi|2|3|4|5)$/i, '')
    .replace(/[:\-–—_.'’"!?/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped.length < 3) return null;
  return stripped;
}

export function buildFranchiseStreamingLinksMap(params: {
  animeEntries: LibraryEntry[];
  directLinksByAniListId: Map<number, WatchLinkItem[]>;
  externalMetaById?: Record<number, { relations?: AniListMedia['relations'] }>;
  aliases?: Record<string, string>;
}): Map<number, WatchLinkItem[]> {
  const { animeEntries, directLinksByAniListId, externalMetaById = {}, aliases = {} } = params;
  const entryById = new Map<number, LibraryEntry>();
  const adjacency = new Map<number, Set<number>>();
  const byBaseTitle = new Map<string, number[]>();

  const connect = (a: number, b: number) => {
    if (a === b) return;
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  };

  const isSeriesLike = (entry?: LibraryEntry | null): boolean => {
    const f = String(entry?.media?.format || 'TV').toUpperCase();
    return SEASON_SERIES_FORMATS.has(f);
  };

  for (const e of animeEntries) {
    entryById.set(e.anilist_id, e);
    if (!isSeriesLike(e)) continue;

    const rawCandidates = [
      e.media.title?.romaji,
      e.media.title?.english,
      resolveMediaTitle(e.media, aliases),
    ].filter((t): t is string => Boolean(t && t.trim()));

    const keys = new Set<string>();
    for (const t of rawCandidates) {
      const k = extractBaseFranchiseTitleKey(t);
      if (k) keys.add(k);
    }
    for (const k of keys) {
      const arr = byBaseTitle.get(k) ?? [];
      arr.push(e.anilist_id);
      byBaseTitle.set(k, arr);
    }
  }

  // 1) Connect same-series entries by conservative base title key
  for (const ids of byBaseTitle.values()) {
    if (ids.length < 2) continue;
    for (let i = 1; i < ids.length; i++) {
      connect(ids[0], ids[i]);
    }
  }

  // 2) Connect same-series entries by AniList PREQUEL / SEQUEL / PARENT relations
  const INHERIT_RELATIONS = new Set(['PREQUEL', 'SEQUEL', 'PARENT']);
  for (const e of animeEntries) {
    if (!isSeriesLike(e)) continue;
    const relations = e.media.relations?.edges || externalMetaById[e.anilist_id]?.relations?.edges || [];
    for (const edge of relations) {
      const relType = String(edge?.relationType || '').toUpperCase();
      if (!INHERIT_RELATIONS.has(relType)) continue;
      const node = edge?.node;
      if (!node?.id || String(node.type || '').toUpperCase() !== 'ANIME') continue;
      const nodeFormat = String(node.format || '').toUpperCase();
      if (nodeFormat && !SEASON_SERIES_FORMATS.has(nodeFormat)) continue;
      if (entryById.has(node.id) && isSeriesLike(entryById.get(node.id))) {
        connect(e.anilist_id, node.id);
      }
    }
  }

  // 3) Collect inherited links per connected component
  const inherited = new Map<number, WatchLinkItem[]>();
  const visited = new Set<number>();
  for (const e of animeEntries) {
    const startId = e.anilist_id;
    if (visited.has(startId) || !adjacency.has(startId)) continue;

    const component: number[] = [];
    const queue = [startId];
    visited.add(startId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      component.push(cur);
      for (const next of adjacency.get(cur) || []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (component.length < 2) continue;

    // Sort earlier entries first so Season 1's direct links win over later entries
    component.sort((a, b) => {
      const ya = entryById.get(a)?.media?.seasonYear || entryById.get(a)?.media?.startDate?.year || 9999;
      const yb = entryById.get(b)?.media?.seasonYear || entryById.get(b)?.media?.startDate?.year || 9999;
      return ya - yb || a - b;
    });

    const pool = new Map<WatchLinkProvider, WatchLinkItem>();
    for (const id of component) {
      for (const link of directLinksByAniListId.get(id) || []) {
        const existing = pool.get(link.provider);
        if (!existing || (!existing.direct && link.direct)) {
          pool.set(link.provider, link);
        }
      }
    }
    if (!pool.size) continue;

    for (const id of component) {
      const ownProviders = new Set((directLinksByAniListId.get(id) || []).map((l) => l.provider));
      const extras: WatchLinkItem[] = [];
      for (const [provider, link] of pool.entries()) {
        if (!ownProviders.has(provider)) {
          extras.push(link);
        }
      }
      if (extras.length > 0) {
        inherited.set(id, extras);
      }
    }
  }

  return inherited;
}

export function buildAniListAnimeExternalLinks(params: {
  title: string;
  matchedGroups?: AnimeSeriesGroup[];
  externalLinks?: AniListMedia['externalLinks'];
  jellyfinServerUrl?: string | null;
  jellyfinCatalogMatch?: JellyfinCatalogItemRef | null;
  plexServerUrl?: string | null;
  inheritedLinks?: WatchLinkItem[];
}): WatchLinkItem[] {
  const {
    title,
    matchedGroups = [],
    externalLinks,
    jellyfinServerUrl,
    jellyfinCatalogMatch,
    plexServerUrl,
    inheritedLinks = [],
  } = params;
  const links: WatchLinkItem[] = [];

  const upsert = (item: WatchLinkItem) => {
    const idx = links.findIndex((existing) => existing.provider === item.provider);
    if (idx === -1) {
      links.push(item);
    } else if (!links[idx].direct && item.direct) {
      links[idx] = item;
    }
  };

  // 1) Include platforms where the user actually watched/has this title in history
  if (matchedGroups.length > 0) {
    for (const g of matchedGroups) {
      const groupLinks = buildWatchGroupExternalLinks({
        group: g,
        resolvedTitle: title,
        jellyfinServerUrl,
        plexServerUrl,
      });
      for (const item of groupLinks) {
        upsert(item);
      }
    }
  }

  // 2) Include direct link if this title exists on the user's real Jellyfin library catalog
  if (jellyfinServerUrl && jellyfinCatalogMatch?.id) {
    const directUrl = buildJellyfinItemUrl(jellyfinServerUrl, jellyfinCatalogMatch.id);
    if (directUrl && isSafeHttpUrl(directUrl)) {
      upsert({
        provider: 'jellyfin',
        label: STREAMING_ACTION_LABEL.jellyfin,
        url: directUrl,
        direct: true,
      });
    }
  }

  // 3) Include confirmed official streaming links reported by AniList (no blind search fallbacks!)
  for (const confirmed of extractConfirmedStreamingLinksFromAniList(externalLinks)) {
    upsert(confirmed);
  }

  // 4) Include franchise-inherited streaming links for multi-season series (e.g. S2/S3 on same platform as S1)
  for (const inherited of inheritedLinks) {
    if (inherited && isSafeHttpUrl(inherited.url) && !links.some((x) => x.provider === inherited.provider)) {
      links.push(inherited);
    }
  }

  return links;
}

export function buildAniListEpisodeLinks(params: {
  title: string;
  episodeNumber: number;
  matchedRows?: WatchEvent[];
  jellyfinServerUrl?: string | null;
  plexServerUrl?: string | null;
}): WatchLinkItem[] {
  const { title, episodeNumber, matchedRows = [], jellyfinServerUrl, plexServerUrl } = params;
  const links: WatchLinkItem[] = [];
  const epMatches = matchedRows.filter((r) => Number(r.episode) === episodeNumber);

  // Only include episode links for platforms genuinely present in matchedRows
  for (const r of epMatches) {
    for (const item of buildWatchEpisodeLinks(r, title, jellyfinServerUrl, plexServerUrl)) {
      if (!links.some((x) => x.provider === item.provider)) {
        links.push(item);
      }
    }
  }

  return links;
}

const SAFE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{6,32}$/;

export function resolveTrailerEmbedUrl(
  trailer?: { id?: string | null; site?: string | null } | null,
  externalTrailerUrl?: string | null,
): string | null {
  const rawId = trailer?.id?.trim() || '';
  const rawSite = trailer?.site?.trim().toLowerCase() || '';
  if (rawId && SAFE_VIDEO_ID_RE.test(rawId)) {
    if (!rawSite || rawSite === 'youtube') {
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(rawId)}?rel=0`;
    }
    if (rawSite === 'dailymotion') {
      return `https://www.dailymotion.com/embed/video/${encodeURIComponent(rawId)}`;
    }
  }

  if (externalTrailerUrl && isSafeHttpUrl(externalTrailerUrl)) {
    try {
      const parsed = new URL(externalTrailerUrl);
      const host = parsed.hostname.toLowerCase();
      if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
        const vParam = parsed.searchParams.get('v')?.trim() || '';
        const embedMatch = parsed.pathname.match(/\/(?:embed|shorts)\/([a-zA-Z0-9_-]{6,32})/);
        const videoId = SAFE_VIDEO_ID_RE.test(vParam)
          ? vParam
          : embedMatch && SAFE_VIDEO_ID_RE.test(embedMatch[1])
            ? embedMatch[1]
            : '';
        if (videoId) {
          return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0`;
        }
      }
      if (host === 'youtu.be') {
        const videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
        if (SAFE_VIDEO_ID_RE.test(videoId)) {
          return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0`;
        }
      }
      if (host.includes('dailymotion.com')) {
        const match = parsed.pathname.match(/\/(?:video|embed\/video)\/([a-zA-Z0-9_-]{4,24})/);
        if (match && SAFE_VIDEO_ID_RE.test(match[1])) {
          return `https://www.dailymotion.com/embed/video/${encodeURIComponent(match[1])}`;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

const SPINOFF_TITLE_HINT_RE = /\b(spin[\s-]?off|gaiden|side\s*story|another\s*story|sword\s*oratoria|shorts?)\b/i;

export function normalizeDiscoverFranchiseRoot(title: string): string {
  let clean = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ');

  // Strip season/part/chapter/movie/film/special/episode-of suffixes while keeping core franchise title
  clean = clean
    .replace(/[:\-–—]\s*(?:season|temporada|part|parte|cour|arc|chapter|cap|capt\.?|film|movie|oav|ova|special|especial|episode\s+of|heart\s+of|strong\s+world|stampede|3d2y|final\s+season|the\s+final|the\s+movie)\b.*$/i, '')
    .replace(/\b(?:season|temporada|part|parte|chapter|arc)\s*\d+\b.*$/i, '')
    .replace(/\b(?:\d+(?:st|nd|rd|th))\s+season\b.*$/i, '')
    .replace(/\b(?:film|movie|episode\s+of|special)\s*[:\-–—]?\s*[a-z0-9].*$/i, '')
    .replace(/\b(ova|ona|special|specials|the\s+movie)\b$/i, '')
    .replace(/\s+(?:ii|iii|iv|v|vi|2|3|4|5)$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  return clean;
}

export function isDiscoverSpinOffCandidate(
  media: Partial<AniListMedia>,
  aliases: Record<string, string> = {},
): boolean {
  const title = resolveMediaTitle(media, aliases);
  if (SPINOFF_TITLE_HINT_RE.test(title)) return true;
  return Boolean(
    media.relations?.edges?.some((e) => String(e?.relationType || '').toUpperCase() === 'SPIN_OFF'),
  );
}

function getDiscoverFormatPriority(format?: string | null): number {
  const f = (format || '').toUpperCase();
  if (f === 'TV') return 6;
  if (f === 'MANGA') return 6;
  if (f === 'ONA') return 5;
  if (f === 'NOVEL' || f === 'ONE_SHOT') return 4;
  if (f === 'MOVIE') return 3;
  if (f === 'TV_SHORT') return 2;
  if (f === 'OVA' || f === 'SPECIAL') return 1;
  return 0;
}

export interface DiscoverFranchiseGroup<T = AniListMedia> {
  primary: T;
  siblings: AniListMedia[];
}

/**
 * Collapses multiple seasons, sequels, prequels, alternate adaptations and movies of the
 * same franchise into a single primary recommendation + expandable siblings list,
 * while explicitly preserving spin-offs (e.g. Danmachi vs Sword Oratoria) as separate cards.
 */
export function deduplicateDiscoverByFranchise<T extends AniListMedia>(
  items: T[],
  aliases: Record<string, string> = {},
): Array<DiscoverFranchiseGroup<T>> {
  if (!items.length) return [];

  const n = items.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const idToIndex = new Map<number, number>();
  const spinOffPairSet = new Set<string>();
  const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

  items.forEach((item, idx) => {
    idToIndex.set(item.id, idx);
  });

  // 1) Identify direct SPIN_OFF relationships so we never collapse genuine spin-offs
  items.forEach((item, idx) => {
    for (const edge of item.relations?.edges || []) {
      const targetId = edge?.node?.id;
      if (!targetId) continue;
      const targetIdx = idToIndex.get(targetId);
      if (targetIdx == null) continue;
      if (edge.relationType === 'SPIN_OFF') {
        spinOffPairSet.add(pairKey(idx, targetIdx));
      }
    }
  });

  // 2) Connect non-spinoff franchise relations AND items sharing a common external franchise parent ID
  // (e.g. One Piece Film: Red, Episode of Nami & Episode of Merry all link to One Piece #21 via SIDE_STORY/PARENT).
  const COLLAPSE_RELATIONS = new Set([
    'SEQUEL',
    'PREQUEL',
    'ADAPTATION',
    'ALTERNATIVE',
    'PARENT',
    'SIDE_STORY',
    'SUMMARY',
    'COMPILATION',
    'CONTAINS',
    'OTHER',
  ]);
  const externalAnchorBucket = new Map<number, number>();
  items.forEach((item, idx) => {
    const title = resolveMediaTitle(item, aliases);
    const isSpinTitle = SPINOFF_TITLE_HINT_RE.test(title);
    for (const edge of item.relations?.edges || []) {
      const rel = String(edge?.relationType || '').toUpperCase();
      const targetId = edge?.node?.id;
      if (!targetId || !COLLAPSE_RELATIONS.has(rel)) continue;
      const targetIdx = idToIndex.get(targetId);
      if (targetIdx != null) {
        if (spinOffPairSet.has(pairKey(idx, targetIdx))) continue;
        const targetTitle = resolveMediaTitle(items[targetIdx], aliases);
        if (isSpinTitle || SPINOFF_TITLE_HINT_RE.test(targetTitle)) continue;
        union(idx, targetIdx);
      } else if (!isSpinTitle) {
        const anchorOwner = externalAnchorBucket.get(targetId);
        if (anchorOwner == null) {
          externalAnchorBucket.set(targetId, idx);
        } else if (!spinOffPairSet.has(pairKey(idx, anchorOwner))) {
          union(idx, anchorOwner);
        }
      }
    }
  });

  // 3) Also collapse by normalized franchise title root (e.g. "Re:ZERO Chapter 2/3/4", "One Piece Film: Red/Gold/Z", "One Piece: Episode of Nami")
  const titleRoots = items.map((item) => {
    const title = resolveMediaTitle(item, aliases);
    const isSpin = SPINOFF_TITLE_HINT_RE.test(title);
    const root = normalizeDiscoverFranchiseRoot(title);
    return { isSpin, root };
  });

  const rootBucket = new Map<string, number>();
  items.forEach((item, idx) => {
    const { isSpin, root } = titleRoots[idx];
    if (isSpin || root.length < 4) return;
    const bucketKey = `${item.type || 'ANY'}:${root}`;
    const existing = rootBucket.get(bucketKey);
    if (existing == null) {
      rootBucket.set(bucketKey, idx);
    } else if (!spinOffPairSet.has(pairKey(idx, existing))) {
      union(idx, existing);
    }
  });

  // 4) Collect connected groups in original affinity ranking order
  const groupsMap = new Map<number, T[]>();
  const groupOrder: number[] = [];
  items.forEach((item, idx) => {
    const root = find(idx);
    if (!groupsMap.has(root)) {
      groupsMap.set(root, []);
      groupOrder.push(root);
    }
    groupsMap.get(root)!.push(item);
  });

  return groupOrder.map((root) => {
    const members = groupsMap.get(root)!;
    if (members.length === 1) {
      return { primary: members[0], siblings: [] };
    }
    // Prefer mainline TV/MANGA over MOVIE/OVA/SPECIAL, preserving affinity/input order as tie-breaker
    const sorted = [...members].sort((a, b) => {
      const pDiff = getDiscoverFormatPriority(b.format) - getDiscoverFormatPriority(a.format);
      if (pDiff !== 0) return pDiff;
      return items.indexOf(a) - items.indexOf(b);
    });
    return {
      primary: sorted[0],
      siblings: sorted.slice(1),
    };
  });
}

export interface WatchHistoryGapSample {
  id: string;
  title: string;
  missingCount: number;
  ranges: string[];
  probableCause?: string;
}

export interface WatchHistorySortDivergenceSample {
  id: string;
  title: string;
  sortDay: string;
  latestRowDay: string;
}

export interface WatchHistoryLooseEpisodeSample {
  id: string;
  title: string;
  showTitle: string;
}

export interface WatchHistoryMovieInSeriesSample {
  id: string;
  title: string;
  tmdbId: number | null;
}

export interface WatchHistoryIntegritySummary {
  totalGroups: number;
  gapGroupsCount: number;
  totalMissingEpisodes: number;
  gapSamples: WatchHistoryGapSample[];
  sortDivergenceCount: number;
  sortDivergenceSamples: WatchHistorySortDivergenceSample[];
  looseEpisodeCardsCount: number;
  looseEpisodeSamples: WatchHistoryLooseEpisodeSample[];
  moviesInSeriesCount: number;
  moviesInSeriesSamples: WatchHistoryMovieInSeriesSample[];
}

function toIsoDayString(iso?: string | null): string {
  const raw = typeof iso === 'string' ? iso.trim() : '';
  if (!raw) return '';
  const ms = Date.parse(raw);
  if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : '';
}

/**
 * Audita a integridade do histórico de episódios dos grupos de streaming:
 * - Lacunas intermediárias dentro da mesma temporada (ex.: EP 1 e EP 7 sem EP 2–6).
 * - Divergência entre o dia usado em `getWatchGroupSortTimestamp(group)` (sortDate)
 *   e a data mais recente presente nas linhas do grupo.
 * - (a) Episódios soltos `<Episódio>-<Série>` exibidos como cards em Séries.
 * - (b) Filmes com `tmdbMeta.mediaType === 'movie'` aparecendo em Séries.
 */
export function analyzeWatchHistoryIntegrity(
  groups: Array<Pick<AnimeSeriesGroup, 'id' | 'title' | 'rows' | 'latestDate'>> = [],
  options?: {
    seriesGroups?: Array<Pick<AnimeSeriesGroup, 'id' | 'title' | 'rows' | 'latestDate'>>;
    tmdbCoverCache?: Record<
      string,
      { id?: number; mediaType?: string; unmatched?: boolean } | undefined
    >;
    categoryOverrides?: Record<string, 'anime' | 'series' | 'movie' | undefined>;
  },
): WatchHistoryIntegritySummary {
  const gapAll: WatchHistoryGapSample[] = [];
  const divergenceAll: WatchHistorySortDivergenceSample[] = [];
  const looseAll: WatchHistoryLooseEpisodeSample[] = [];
  const moviesInSeriesAll: WatchHistoryMovieInSeriesSample[] = [];
  let totalMissingEpisodes = 0;

  for (const group of groups) {
    if (!group) continue;
    const rows = Array.isArray(group.rows) ? group.rows : [];

    // 1) Lacunas intermediárias por temporada
    const epsBySeason = new Map<number, Set<number>>();
    let latestRowDate = '';
    for (const r of rows) {
      if (r.date) {
        latestRowDate = pickLaterIsoDate(latestRowDate, r.date);
      }
      const epRaw = r.episode;
      if (epRaw == null) continue;
      const ep = Number(epRaw);
      if (!Number.isInteger(ep) || ep <= 0) continue;
      const seasonRaw = r.season;
      const season =
        seasonRaw != null && Number.isFinite(Number(seasonRaw)) && Number(seasonRaw) >= 0
          ? Math.round(Number(seasonRaw))
          : 1;
      const set = epsBySeason.get(season) ?? new Set<number>();
      set.add(ep);
      epsBySeason.set(season, set);
    }

    let missingInGroup = 0;
    const ranges: string[] = [];
    const sortedSeasons = [...epsBySeason.keys()].sort((a, b) => a - b);
    for (const season of sortedSeasons) {
      const nums = [...epsBySeason.get(season)!].sort((a, b) => a - b);
      for (let i = 1; i < nums.length; i++) {
        const gap = nums[i] - nums[i - 1] - 1;
        if (gap > 0) {
          missingInGroup += gap;
          const start = nums[i - 1] + 1;
          const end = nums[i] - 1;
          ranges.push(start === end ? `T${season}: EP ${start}` : `T${season}: EP ${start}–${end}`);
        }
      }
    }
    if (missingInGroup > 0) {
      totalMissingEpisodes += missingInGroup;
      const providers = new Set(rows.map((r) => String(r.provider || '').trim().toLowerCase()).filter(Boolean));
      const hasUnnumbered = rows.some((r) => r.episode == null || !Number.isInteger(Number(r.episode)));
      const probableCause = hasUnnumbered
        ? 'Episódios sem numeração misturados no histórico (podem preencher a lacuna).'
        : providers.size > 1
          ? 'Histórico distribuído entre múltiplos streamings com possível episódio não sincronizado.'
          : missingInGroup >= 5
            ? 'Trecho não importado ou episódios ainda não marcados na plataforma de origem.'
            : 'Episódio intermediário não assistido, pulado ou ausente na importação.';
      gapAll.push({
        id: group.id,
        title: group.title || 'Título não identificado',
        missingCount: missingInGroup,
        ranges: ranges.slice(0, 3),
        probableCause,
      });
    }

    // 2) Divergência sortDate (getWatchGroupSortTimestamp) vs. última row.date
    const latestRowDay = toIsoDayString(latestRowDate);
    if (latestRowDay) {
      const sortTs = getWatchGroupSortTimestamp(group);
      const sortDay = sortTs > 0 ? new Date(sortTs * 1000).toISOString().slice(0, 10) : '';
      if (sortDay !== latestRowDay) {
        divergenceAll.push({
          id: group.id,
          title: group.title || 'Título não identificado',
          sortDay: sortDay || 'sem atividade válida',
          latestRowDay,
        });
      }
    }
  }

  // 3) Diagnósticos específicos da aba Séries
  const seriesToScan = options?.seriesGroups ?? [];
  const tmdbCache = options?.tmdbCoverCache ?? {};
  const overrides = options?.categoryOverrides ?? {};
  if (seriesToScan.length > 0) {
    const parentKeys = new Set<string>();
    for (const sg of seriesToScan) {
      if (!sg || isUnidentifiedWatchTitle(sg.title) || isNonWorkNoiseTitle(sg.title)) continue;
      if (extractLooseEpisodeDashCandidates(sg.title).some((c) => c.tightHyphen && c.isStrongSignal)) {
        continue;
      }
      const k = normalizeCrossPlatformTitleKey(sg.title);
      if (k && k.length >= 3) parentKeys.add(k);
    }

    for (const sg of seriesToScan) {
      if (!sg) continue;
      // (a) Episódios soltos exibidos como cards em Séries (hífen `<Episódio>-<Série>` e dois-pontos `<Série>: <Episódio>`)
      let matchedLooseShow: string | null = null;
      if (!isUnidentifiedWatchTitle(sg.title) && !isNonWorkNoiseTitle(sg.title) && /[-–—]/.test(sg.title)) {
        const candidates = extractLooseEpisodeDashCandidates(sg.title);
        const loose = candidates.find(
          (c) =>
            c.isStrongSignal ||
            (c.tightHyphen && parentKeys.has(normalizeCrossPlatformTitleKey(c.showTitle))),
        );
        if (loose) matchedLooseShow = loose.showTitle;
      }
      if (!matchedLooseShow && !isUnidentifiedWatchTitle(sg.title) && !isNonWorkNoiseTitle(sg.title) && sg.title.includes(':')) {
        const colonCandidates = extractLooseEpisodeColonCandidates(sg.title);
        const looseColon = colonCandidates.find(
          (c) =>
            c.hasExplicitEpisodeSuffix ||
            (sg.rows.length <= 2 &&
              !sg.rows.some((r) => (r.season ?? 0) > 1) &&
              parentKeys.has(normalizeCrossPlatformTitleKey(c.showTitle))),
        );
        if (looseColon) matchedLooseShow = looseColon.showTitle;
      }
      if (matchedLooseShow) {
        looseAll.push({
          id: sg.id,
          title: sg.title,
          showTitle: matchedLooseShow,
        });
      }

      // (b) Filmes com mediaType === 'movie' aparecendo em Séries
      const tmdb = tmdbCache[sg.id];
      if (tmdb && !tmdb.unmatched && tmdb.mediaType === 'movie' && overrides[sg.id] !== 'series') {
        moviesInSeriesAll.push({
          id: sg.id,
          title: sg.title || 'Título não identificado',
          tmdbId: typeof tmdb.id === 'number' ? tmdb.id : null,
        });
      }
    }
  }

  gapAll.sort((a, b) => b.missingCount - a.missingCount || a.title.localeCompare(b.title, 'pt-BR'));
  divergenceAll.sort(
    (a, b) => b.latestRowDay.localeCompare(a.latestRowDay) || a.title.localeCompare(b.title, 'pt-BR'),
  );
  looseAll.sort((a, b) => a.showTitle.localeCompare(b.showTitle, 'pt-BR') || a.title.localeCompare(b.title, 'pt-BR'));
  moviesInSeriesAll.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));

  return {
    totalGroups: groups.length,
    gapGroupsCount: gapAll.length,
    totalMissingEpisodes,
    gapSamples: gapAll.slice(0, 5),
    sortDivergenceCount: divergenceAll.length,
    sortDivergenceSamples: divergenceAll.slice(0, 5),
    looseEpisodeCardsCount: looseAll.length,
    looseEpisodeSamples: looseAll.slice(0, 5),
    moviesInSeriesCount: moviesInSeriesAll.length,
    moviesInSeriesSamples: moviesInSeriesAll.slice(0, 5),
  };
}

export interface PersonPortfolioWork {
  key: string;
  title: string;
  kind: 'ANIME' | 'MANGA' | 'COMIC' | 'MOVIE' | 'TV';
  role: string | null;
  department?: 'acting' | 'crew';
  year: number | null;
  coverUrl: string | null;
  inCatalog: boolean;
  completed: boolean;
  statusLabel: string | null;
  anilistId?: number;
  tmdbId?: number;
  tmdbMediaType?: TmdbMediaType;
  comicId?: string;
}

export interface PersonPortfolioSummary {
  works: PersonPortfolioWork[];
  catalogCount: number;
  completedCount: number;
  totalCount: number;
  badges: string[];
}

const THANKS_OR_MINOR_ROLE_RE =
  /\b(?:thanks|special thanks|acknowledg|self|himself|herself|themselves|archive footage|uncredited|cameo|voice\s*\(uncredited\)|extras?|stand[\s-]?in|stunt\s+double|assistant|runner|driver|catering|grip|gaffer|security|publicist|consultant|advisor|adr\b)\b/i;

const DIRECTOR_OR_CREATOR_ROLE_RE =
  /\b(?:director|diretor|creator|criador|showrunner|writer|roteir|screenplay|story|original creator|manga|author|autor|series composition)\b/i;

function isSecondaryOrThanksRole(role?: string | null): boolean {
  if (!role) return false;
  return THANKS_OR_MINOR_ROLE_RE.test(role);
}

function resolvePersonRoleRelevanceRank(
  work: Pick<PersonPortfolioWork, 'role' | 'department'>,
  roleHint?: string | null,
): number {
  const role = String(work.role || '').trim();
  const hint = normalizeSearchText(roleHint || '');
  const isThanks = isSecondaryOrThanksRole(role);
  if (isThanks) return 0; // Thanks / créditos secundários sempre por último

  const prefersCreator = /diret|director|criador|creator|writer|roteir|autor|author|showrunner|mangaka|story|compos/.test(hint);
  const prefersActing = /atriz|ator|act|cast|acting|interpreta|elenco/.test(hint);

  const isDirectorOrCreator = DIRECTOR_OR_CREATOR_ROLE_RE.test(role);
  const isActing = work.department === 'acting' || (!work.department && !isDirectorOrCreator && Boolean(role));

  if (prefersCreator) {
    if (isDirectorOrCreator) return 4;
    if (work.department === 'crew' && !isThanks) return 3;
    if (isActing) return 2;
    return 1;
  }
  if (prefersActing) {
    if (isActing) return 4;
    if (isDirectorOrCreator) return 3;
    if (work.department === 'crew') return 2;
    return 1;
  }
  // Sem roleHint claro: atuação/direção/criação na frente de outros créditos técnicos
  if (isActing || isDirectorOrCreator) return 3;
  if (work.department === 'crew') return 2;
  return 1;
}

export function buildPersonPortfolioSummary(params: {
  personName: string;
  roleHint?: string | null;
  tmdbCredits?: TmdbPersonCreditItem[];
  anilistCredits?: AniListStaffCreditItem[];
  animeEntries?: LibraryEntry[];
  mangaEntries?: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  tmdbWatchGroupsByKey?: Map<
    string,
    {
      title: string;
      ptTitle?: string | null;
      originalTitle?: string | null;
      englishTitle?: string | null;
      completed: boolean;
      inProgress?: boolean;
      posterUrl?: string | null;
      year?: number | null;
    }
  >;
  manualWatchEntries?: Record<
    string,
    {
      tmdbId: number;
      mediaType: TmdbMediaType;
      title: string;
      watchedDate?: string | null;
      status?: 'CURRENT' | 'COMPLETED';
      episodesWatched?: number | null;
      totalEpisodes?: number | null;
      posterUrl?: string | null;
      year?: number | null;
    }
  >;
  aliases?: Record<string, string>;
}): PersonPortfolioSummary {
  const {
    personName,
    roleHint,
    tmdbCredits = [],
    anilistCredits = [],
    animeEntries = [],
    mangaEntries = [],
    comicsEntries = [],
    tmdbWatchGroupsByKey,
    manualWatchEntries = {},
    aliases = {},
  } = params;

  const normPerson = normalizeSearchText(personName);
  const worksByKey = new Map<string, PersonPortfolioWork>();
  const animeById = new Map<number, LibraryEntry>();
  const mangaById = new Map<number, LibraryEntry>();

  for (const e of animeEntries) {
    if (e?.media?.id) animeById.set(e.media.id, e);
  }
  for (const e of mangaEntries) {
    if (e?.media?.id) mangaById.set(e.media.id, e);
  }

  const manualByTmdbKey = new Map<
    string,
    {
      watchedDate: string;
      title: string;
      completed: boolean;
    }
  >();
  for (const m of Object.values(manualWatchEntries)) {
    if (m?.tmdbId > 0 && (m.mediaType === 'movie' || m.mediaType === 'tv')) {
      const hasPartial =
        m.status === 'CURRENT' ||
        (m.episodesWatched != null &&
          m.totalEpisodes != null &&
          m.totalEpisodes > 0 &&
          m.episodesWatched < m.totalEpisodes);
      const isCompleted = m.status === 'COMPLETED' || !hasPartial;
      manualByTmdbKey.set(`${m.mediaType}:${m.tmdbId}`, {
        watchedDate: m.watchedDate || '',
        title: m.title,
        completed: isCompleted,
      });
    }
  }

  const isEntryCompleted = (e?: LibraryEntry): boolean => {
    if (!e) return false;
    if (e.status === 'COMPLETED') return true;
    const total = e.media_type === 'ANIME' ? publishedAnimeCount(e.media) : e.media?.chapters ?? null;
    return Boolean(total && total > 0 && (e.progress || 0) >= total);
  };

  // Match AniList library entries directly by title/credit ID
  for (const credit of anilistCredits) {
    const key = `anilist:${credit.type}:${credit.id}`;
    const libEntry = credit.type === 'ANIME' ? animeById.get(credit.id) : mangaById.get(credit.id);
    const inCatalog = Boolean(libEntry);
    const completed = isEntryCompleted(libEntry);
    const title = libEntry ? resolveMediaTitle(libEntry.media, aliases) : credit.title;
    const statusKey = libEntry?.status || '';
    const statusLabel = libEntry && statusKey
      ? libEntry.media_type === 'ANIME'
        ? ANIME_STATUS_LABELS[statusKey] || statusKey
        : MANGA_STATUS_LABELS[statusKey] || statusKey
      : null;

    worksByKey.set(key, {
      key,
      title,
      kind: credit.type === 'ANIME' ? 'ANIME' : 'MANGA',
      role: credit.staffRole ?? null,
      department: 'crew',
      year: credit.year ?? null,
      coverUrl: libEntry?.media.coverImage?.large || libEntry?.media.coverImage?.medium || credit.coverUrl || null,
      inCatalog,
      completed,
      statusLabel,
      anilistId: credit.id,
    });
  }

  // Match TMDB credits against watch groups (including movies/series without date), manual entries, and AniList titles
  const libByTitleNorm = new Map<string, LibraryEntry>();
  for (const e of [...animeEntries, ...mangaEntries]) {
    if (!e?.media) continue;
    const titlesToIndex = [
      resolveMediaTitle(e.media, aliases),
      e.media.title?.english,
      e.media.title?.romaji,
      e.media.title?.native,
      ...(Array.isArray(e.media.synonyms) ? e.media.synonyms : []),
    ];
    for (const t of titlesToIndex) {
      const clean = stripAnimeEditionSuffix(t || '');
      for (const variant of [t, clean]) {
        const norm = normalizeSearchText(variant || '');
        if (norm && norm.length >= 2 && !libByTitleNorm.has(norm)) libByTitleNorm.set(norm, e);
      }
    }
  }

  const watchByTitleNorm = new Map<
    string,
    {
      title: string;
      completed: boolean;
      inProgress?: boolean;
      posterUrl?: string | null;
      year?: number | null;
    }
  >();
  if (tmdbWatchGroupsByKey) {
    for (const wg of tmdbWatchGroupsByKey.values()) {
      for (const t of [wg.title, wg.ptTitle, wg.originalTitle, wg.englishTitle]) {
        const clean = stripAnimeEditionSuffix(t || '');
        for (const variant of [t, clean]) {
          const norm = normalizeSearchText(variant || '');
          if (norm && norm.length >= 3 && !watchByTitleNorm.has(norm)) {
            watchByTitleNorm.set(norm, wg);
          }
        }
      }
    }
  }

  // Deduplicate TMDB credits by `${mediaType}:${id}`, preferring higher role relevance when a person has cast + crew credits
  const dedupedTmdbCredits = new Map<string, TmdbPersonCreditItem>();
  for (const credit of tmdbCredits) {
    const tmdbKey = `${credit.mediaType}:${credit.id}`;
    const existing = dedupedTmdbCredits.get(tmdbKey);
    if (!existing) {
      dedupedTmdbCredits.set(tmdbKey, credit);
      continue;
    }
    const existingRank = resolvePersonRoleRelevanceRank(
      { role: existing.role ?? null, department: existing.department },
      roleHint,
    );
    const nextRank = resolvePersonRoleRelevanceRank(
      { role: credit.role ?? null, department: credit.department },
      roleHint,
    );
    if (nextRank > existingRank) {
      dedupedTmdbCredits.set(tmdbKey, {
        ...credit,
        posterUrl: credit.posterUrl ?? existing.posterUrl,
        year: credit.year ?? existing.year,
        originalTitle: credit.originalTitle ?? existing.originalTitle,
      });
    }
  }

  for (const [tmdbKey, credit] of dedupedTmdbCredits.entries()) {
    const key = `tmdb:${tmdbKey}`;
    if (worksByKey.has(key)) continue;

    const cleanCreditTitle = stripAnimeEditionSuffix(credit.title || '');
    const cleanOrigTitle = stripAnimeEditionSuffix(credit.originalTitle || '');
    const watchHit =
      tmdbWatchGroupsByKey?.get(tmdbKey) ||
      watchByTitleNorm.get(normalizeSearchText(credit.title)) ||
      (cleanCreditTitle ? watchByTitleNorm.get(normalizeSearchText(cleanCreditTitle)) : undefined) ||
      (credit.originalTitle
        ? watchByTitleNorm.get(normalizeSearchText(credit.originalTitle))
        : undefined) ||
      (cleanOrigTitle ? watchByTitleNorm.get(normalizeSearchText(cleanOrigTitle)) : undefined);
    const manualHit = manualByTmdbKey.get(tmdbKey);
    const libTitleHit =
      libByTitleNorm.get(normalizeSearchText(credit.title)) ||
      (cleanCreditTitle ? libByTitleNorm.get(normalizeSearchText(cleanCreditTitle)) : undefined) ||
      (credit.originalTitle
        ? libByTitleNorm.get(normalizeSearchText(credit.originalTitle))
        : undefined) ||
      (cleanOrigTitle ? libByTitleNorm.get(normalizeSearchText(cleanOrigTitle)) : undefined);

    const inCatalog = Boolean(watchHit || manualHit || libTitleHit);
    const completed = Boolean(
      watchHit?.completed || manualHit?.completed || isEntryCompleted(libTitleHit),
    );
    const statusLabel = watchHit?.completed
      ? 'Assistido'
      : manualHit
        ? manualHit.completed
          ? manualHit.watchedDate
            ? `Manual · ${manualHit.watchedDate}`
            : 'Assistido (manual)'
          : 'Em andamento (manual)'
        : watchHit?.inProgress
          ? 'Em andamento'
          : libTitleHit?.status
            ? STATUS_LABELS[libTitleHit.status] || libTitleHit.status
            : null;

    worksByKey.set(key, {
      key,
      title: credit.title,
      kind: credit.mediaType === 'movie' ? 'MOVIE' : 'TV',
      role: credit.role ?? null,
      department: credit.department,
      year: credit.year ?? null,
      coverUrl: credit.posterUrl ?? watchHit?.posterUrl ?? null,
      inCatalog,
      completed,
      statusLabel,
      tmdbId: credit.id,
      tmdbMediaType: credit.mediaType,
    });
  }

  // Also scan comics entries by writer/artist/staffCredits normalized name
  if (normPerson.length >= 3) {
    for (const comic of comicsEntries) {
      if (!comic?.id) continue;
      const writers = Array.isArray(comic.writers) ? comic.writers : [];
      const artists = Array.isArray(comic.artists) ? comic.artists : [];
      const staff = Array.isArray(comic.staffCredits) ? comic.staffCredits : [];

      const matchedWriter = writers.some((w) => normalizeSearchText(w) === normPerson);
      const matchedArtist = artists.some((a) => normalizeSearchText(a) === normPerson);
      const matchedStaff = staff.find((s) => normalizeSearchText(s.name) === normPerson);

      if (!matchedWriter && !matchedArtist && !matchedStaff) continue;

      const key = `comic:${comic.id}`;
      const role = matchedStaff?.role || (matchedWriter && matchedArtist ? 'Roteiro e Arte' : matchedWriter ? 'Roteiro' : 'Arte');
      worksByKey.set(key, {
        key,
        title: comic.title,
        kind: 'COMIC',
        role,
        department: 'crew',
        year: comic.year ?? null,
        coverUrl: comic.coverUrl ?? null,
        inCatalog: true,
        completed: comic.status === 'COMPLETED',
        statusLabel: comic.status === 'COMPLETED' ? 'Concluído' : comic.status === 'CURRENT' ? 'Lendo' : null,
        comicId: comic.id,
      });
    }
  }

  const works = [...worksByKey.values()].sort((a, b) => {
    const aIsThanks = isSecondaryOrThanksRole(a.role);
    const bIsThanks = isSecondaryOrThanksRole(b.role);
    if (aIsThanks !== bIsThanks) return aIsThanks ? 1 : -1;
    if (a.completed !== b.completed) return a.completed ? -1 : 1;
    if (a.inCatalog !== b.inCatalog) return a.inCatalog ? -1 : 1;
    const rankDiff =
      resolvePersonRoleRelevanceRank(b, roleHint) - resolvePersonRoleRelevanceRank(a, roleHint);
    if (rankDiff !== 0) return rankDiff;
    return (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title, 'pt-BR');
  });

  const catalogCount = works.filter((w) => w.inCatalog).length;
  const completedCount = works.filter((w) => w.completed).length;
  const totalCount = works.length;

  const badges: string[] = [];
  if (completedCount >= 1) badges.push('Concluído');
  else if (catalogCount >= 1) badges.push('No catálogo');

  if (catalogCount >= 10) badges.push('Coleção 10+');
  else if (catalogCount >= 5) badges.push('Coleção 5+');
  else if (catalogCount >= 3) badges.push('Coleção 3+');

  if (catalogCount >= 2 && roleHint) {
    const low = roleHint.toLowerCase();
    if (/diret|director|criador|creator/.test(low)) badges.push('Diretor/Criador recorrente');
    else if (/roteir|writer|autor|story|original creator/.test(low)) badges.push('Autor recorrente');
    else if (/compos|music/.test(low)) badges.push('Compositor recorrente');
  }

  return {
    works,
    catalogCount,
    completedCount,
    totalCount,
    badges,
  };
}

export type CrossMediaAuditCategory =
  | 'missing_cover'
  | 'missing_total'
  | 'title_divergence'
  | 'short_or_special'
  | 'batch_anomaly';

export interface CrossMediaAuditItem {
  id: string;
  category: CrossMediaAuditCategory;
  severity: 'high' | 'warning' | 'info';
  title: string;
  subtitle: string;
  mediaKind: 'anime' | 'manga' | 'series' | 'movie';
  openKind: 'manga' | 'anime_anilist' | 'watch_group';
  openId: string | number;
  count?: number;
}

export interface CrossMediaAuditSummary {
  items: CrossMediaAuditItem[];
  counts: Record<CrossMediaAuditCategory, number>;
  highBatchCount: number;
  normalBingeCount: number;
  reportText: string;
}

const SHORT_OR_SPECIAL_TITLE_RE = /\b(?:shorts?|mini\s*anime|chibi|specials?|ova|ona|recap|bonus)\b/i;

export function buildCrossMediaAuditDiagnostics(params: {
  mangaEntries?: LibraryEntry[];
  animeEntries?: LibraryEntry[];
  animeGroups?: AnimeSeriesGroup[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases?: Record<string, string>;
}): CrossMediaAuditSummary {
  const {
    mangaEntries = [],
    animeEntries = [],
    animeGroups = [],
    seriesGroups = [],
    movieGroups = [],
    animeMetadata = {},
    animeCoverCache = {},
    tmdbCoverCache = {},
    aliases = {},
  } = params;

  const items: CrossMediaAuditItem[] = [];
  const seen = new Set<string>();
  const push = (item: CrossMediaAuditItem) => {
    const key = `${item.category}:${item.openKind}:${item.openId}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  let highBatchCount = 0;
  let normalBingeCount = 0;

  // 1) Mangás
  for (const e of mangaEntries) {
    const m = e.media;
    const title = resolveMediaTitle(m, aliases);
    const cover = resolveCoverUrl(m);
    if (!cover) {
      push({
        id: `mc:manga:${e.anilist_id}`,
        category: 'missing_cover',
        severity: 'warning',
        title,
        subtitle: 'Mangá sem capa no AniList',
        mediaKind: 'manga',
        openKind: 'manga',
        openId: e.anilist_id,
      });
    }
    const romaji = (m.title?.romaji || '').trim();
    const eng = (m.title?.english || '').trim();
    const alias = (aliases[String(e.anilist_id)] || '').trim();
    if (alias && eng && normalizeSearchText(alias) !== normalizeSearchText(eng) && normalizeSearchText(alias) !== normalizeSearchText(romaji)) {
      push({
        id: `td:manga:${e.anilist_id}`,
        category: 'title_divergence',
        severity: 'info',
        title: alias,
        subtitle: `Alias local diverge do canônico: ${eng || romaji}`,
        mediaKind: 'manga',
        openKind: 'manga',
        openId: e.anilist_id,
      });
    }
  }

  // 2) Animes (AniList)
  for (const e of animeEntries) {
    const m = e.media;
    const title = resolveMediaTitle(m, aliases);
    const cover = resolveCoverUrl(m);
    if (!cover) {
      push({
        id: `mc:anime:${e.anilist_id}`,
        category: 'missing_cover',
        severity: 'warning',
        title,
        subtitle: 'Anime sem capa no AniList',
        mediaKind: 'anime',
        openKind: 'anime_anilist',
        openId: e.anilist_id,
      });
    }
    const isShort =
      m.format === 'SPECIAL' ||
      m.format === 'TV_SHORT' ||
      SHORT_OR_SPECIAL_TITLE_RE.test(title) ||
      SHORT_OR_SPECIAL_TITLE_RE.test(m.title?.english || '') ||
      SHORT_OR_SPECIAL_TITLE_RE.test(m.title?.romaji || '');
    if (isShort) {
      push({
        id: `ss:anime:${e.anilist_id}`,
        category: 'short_or_special',
        severity: 'info',
        title,
        subtitle: `Curta/especial (${m.format || 'SPECIAL'})`,
        mediaKind: 'anime',
        openKind: 'anime_anilist',
        openId: e.anilist_id,
      });
    }
    if (!m.episodes && m.format !== 'MOVIE') {
      push({
        id: `mt:anime:${e.anilist_id}`,
        category: 'missing_total',
        severity: 'info',
        title,
        subtitle: `Sem total de episódios informado (${e.progress || 0} assistidos)`,
        mediaKind: 'anime',
        openKind: 'anime_anilist',
        openId: e.anilist_id,
      });
    }
    const canonical = (m.title?.english || m.title?.romaji || '').trim();
    const alias = (aliases[String(e.anilist_id)] || '').trim();
    if (
      alias &&
      canonical &&
      normalizeSearchText(alias) !== normalizeSearchText(canonical) &&
      normalizeSearchText(alias) !== normalizeSearchText(m.title?.romaji || '')
    ) {
      push({
        id: `td:anime:${e.anilist_id}`,
        category: 'title_divergence',
        severity: 'info',
        title: alias,
        subtitle: `PT-BR/local diverge do canônico: ${canonical}`,
        mediaKind: 'anime',
        openKind: 'anime_anilist',
        openId: e.anilist_id,
      });
    }
  }

  // 3) Watch groups (Animes, Séries, Filmes)
  const checkWatchGroups = (groups: AnimeSeriesGroup[], mediaKind: 'anime' | 'series' | 'movie') => {
    for (const g of groups) {
      const meta = animeMetadata[g.id];
      const aCache = animeCoverCache[g.id];
      const tCache = tmdbCoverCache[g.id];
      const displayTitle =
        mediaKind === 'anime'
          ? resolveWatchGroupTitle(g, meta, undefined, aCache, aliases)
          : meta?.customTitle?.trim() || (tCache && !tCache.unmatched ? tCache.title : '') || g.title;
      const hasCover =
        mediaKind === 'anime'
          ? Boolean((aCache?.url && isSafeHttpUrl(aCache.url)) || getGroupLatestThumbnail(g.rows))
          : Boolean((tCache && !tCache.unmatched && tCache.url && isSafeHttpUrl(tCache.url)) || getGroupLatestThumbnail(g.rows));
      if (!hasCover) {
        push({
          id: `mc:g:${g.id}`,
          category: 'missing_cover',
          severity: 'warning',
          title: displayTitle,
          subtitle: `${mediaKind === 'movie' ? 'Filme' : mediaKind === 'series' ? 'Série' : 'Anime'} sem capa`,
          mediaKind,
          openKind: 'watch_group',
          openId: g.id,
        });
      }

      if (mediaKind !== 'movie') {
        const knownTotal =
          meta?.seriesEpisodes ??
          meta?.episodes ??
          (mediaKind === 'anime' ? aCache?.seriesEpisodes ?? aCache?.episodes : tCache?.numberOfEpisodes) ??
          null;
        if (!knownTotal || knownTotal <= 0) {
          push({
            id: `mt:g:${g.id}`,
            category: 'missing_total',
            severity: 'info',
            title: displayTitle,
            subtitle: `${g.uniqueEpisodeCount} ep. registrados · sem total definido`,
            mediaKind,
            openKind: 'watch_group',
            openId: g.id,
          });
        }
      }

      // PT-BR vs canonical divergence (e.g. Canções da Noite vs Call of the Night)
      const ptCandidate = (
        meta?.customTitle ||
        tCache?.ptTitle ||
        g.title ||
        ''
      ).trim();
      const canonicalCandidate = (
        (mediaKind === 'anime' ? aCache?.title : tCache?.englishTitle || tCache?.originalTitle) ||
        ''
      ).trim();
      if (
        ptCandidate &&
        canonicalCandidate &&
        normalizeSearchText(ptCandidate) !== normalizeSearchText(canonicalCandidate) &&
        !(
          normalizeSearchText(ptCandidate).includes(normalizeSearchText(canonicalCandidate)) ||
          normalizeSearchText(canonicalCandidate).includes(normalizeSearchText(ptCandidate))
        )
      ) {
        push({
          id: `td:g:${g.id}`,
          category: 'title_divergence',
          severity: 'info',
          title: ptCandidate,
          subtitle: `Exibido como "${ptCandidate}" · canônico "${canonicalCandidate}"`,
          mediaKind,
          openKind: 'watch_group',
          openId: g.id,
        });
      }

      if (SHORT_OR_SPECIAL_TITLE_RE.test(displayTitle) || SHORT_OR_SPECIAL_TITLE_RE.test(g.title)) {
        push({
          id: `ss:g:${g.id}`,
          category: 'short_or_special',
          severity: 'info',
          title: displayTitle,
          subtitle: 'Possível curta / especial / OVA detectado pelo título',
          mediaKind,
          openKind: 'watch_group',
          openId: g.id,
        });
      }

      // Same-day batch / binge detection
      const dayCounts = new Map<string, number>();
      for (const r of g.rows) {
        if (!r.date) continue;
        const day = String(r.date).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          dayCounts.set(day, (dayCounts.get(day) || 0) + 1);
        }
      }
      let peakDay = '';
      let peakCount = 0;
      for (const [day, cnt] of dayCounts.entries()) {
        if (cnt > peakCount) {
          peakCount = cnt;
          peakDay = day;
        }
      }
      if (peakCount >= 10) {
        highBatchCount += 1;
        push({
          id: `ba:g:${g.id}`,
          category: 'batch_anomaly',
          severity: 'high',
          title: displayTitle,
          subtitle: `Anomalia de lote: ${peakCount} itens em ${formatIsoDate(peakDay)}`,
          mediaKind,
          openKind: 'watch_group',
          openId: g.id,
          count: peakCount,
        });
      } else if (peakCount >= 3) {
        normalBingeCount += 1;
        push({
          id: `ba:g:${g.id}`,
          category: 'batch_anomaly',
          severity: 'info',
          title: displayTitle,
          subtitle: `Maratona normal: ${peakCount} ep. em ${formatIsoDate(peakDay)}`,
          mediaKind,
          openKind: 'watch_group',
          openId: g.id,
          count: peakCount,
        });
      }
    }
  };

  checkWatchGroups(animeGroups, 'anime');
  checkWatchGroups(seriesGroups, 'series');
  checkWatchGroups(movieGroups, 'movie');

  const counts: Record<CrossMediaAuditCategory, number> = {
    missing_cover: 0,
    missing_total: 0,
    title_divergence: 0,
    short_or_special: 0,
    batch_anomaly: 0,
  };
  for (const it of items) {
    counts[it.category] += 1;
  }

  const lines: string[] = [
    `Atlas — Autodiagnóstico cruzado (${items.length} registro(s))`,
    `• Sem capa: ${counts.missing_cover}`,
    `• Sem total de episódios: ${counts.missing_total}`,
    `• Divergências PT-BR vs. canônico: ${counts.title_divergence}`,
    `• Curtas / especiais: ${counts.short_or_special}`,
    `• Lotes no mesmo dia: ${highBatchCount} anomalia(s) 10+ · ${normalBingeCount} maratona(s) 3–9`,
  ];
  for (const it of items.slice(0, 80)) {
    lines.push(`[${it.category}] ${it.title} — ${it.subtitle}`);
  }

  return {
    items: items.sort((a, b) => {
      const rank = { high: 0, warning: 1, info: 2 };
      return rank[a.severity] - rank[b.severity] || (b.count || 0) - (a.count || 0) || a.title.localeCompare(b.title, 'pt-BR');
    }),
    counts,
    highBatchCount,
    normalBingeCount,
    reportText: lines.join('\n'),
  };
}

export type StudioDossierKind = 'studio' | 'network' | 'production' | 'publisher' | 'mixed';

export interface StudioDossierTarget {
  name: string;
  kind?: StudioDossierKind;
  source?: 'anilist' | 'tmdb' | 'comics' | 'all';
}

export type StudioPortfolioMediaKind = 'ANIME' | 'TV' | 'MOVIE' | 'COMIC';

export interface StudioPortfolioWork {
  key: string;
  kind: StudioPortfolioMediaKind;
  title: string;
  year: number | null;
  coverUrl: string | null;
  completed: boolean;
  inProgress: boolean;
  personalScore: number | null;
  publicScore: number | null;
  latestActivityTs: number;
  studios: string[];
  roleLabel: string;
  anilistId?: number;
  seriesId?: string;
  tmdbId?: number;
  tmdbMediaType?: TmdbMediaType;
  comicId?: string;
}

export interface StudioPortfolioSummary {
  name: string;
  normalizedKey: string;
  works: StudioPortfolioWork[];
  totalCount: number;
  completedCount: number;
  inProgressCount: number;
  avgPersonalScore: number | null;
  byKind: Record<StudioPortfolioMediaKind, number>;
  relatedNames: string[];
}

export interface StudioFilterOption {
  name: string;
  key: string;
  count: number;
}

export function normalizeStudioName(raw: string | null | undefined): string {
  const cleaned = normalizeSearchText(String(raw || ''))
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\b(?:inc|llc|ltd|limited|corp|corporation|co\s+ltd|gmbh|s\s*a|k\s*k|pty)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

export function normalizeStudioList(
  names: ReadonlyArray<string | null | undefined>,
  maxItems = 10,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const label = String(raw || '').trim();
    if (!label) continue;
    const key = normalizeStudioName(label) || label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function extractAniListStudioNames(
  media?: AniListMedia | null,
  maxItems = 6,
): string[] {
  const nodes = media?.studios?.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) return [];
  const animationFirst = [
    ...nodes.filter((n) => n?.isAnimationStudio && n?.name),
    ...nodes.filter((n) => !n?.isAnimationStudio && n?.name),
  ];
  return normalizeStudioList(
    animationFirst.map((n) => n.name),
    maxItems,
  );
}

export function collectStudioFilterOptions(
  lists: ReadonlyArray<ReadonlyArray<string | null | undefined>>,
): StudioFilterOption[] {
  const map = new Map<string, { name: string; count: number }>();
  for (const list of lists) {
    const seenInItem = new Set<string>();
    for (const raw of list) {
      const label = String(raw || '').trim();
      if (!label) continue;
      const key = normalizeStudioName(label);
      if (!key || seenInItem.has(key)) continue;
      seenInItem.add(key);
      const prev = map.get(key);
      if (prev) {
        prev.count += 1;
        // Keep the cleaner/shorter display name when frequency ties
        if (label.length < prev.name.length && label.length >= 2) {
          prev.name = label;
        }
      } else {
        map.set(key, { name: label, count: 1 });
      }
    }
  }
  return [...map.entries()]
    .map(([key, value]) => ({ key, name: value.name, count: value.count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));
}

export function matchesStudioFilter(
  filterValue: string | null | undefined,
  itemStudios: ReadonlyArray<string | null | undefined>,
): boolean {
  const filterKey = normalizeStudioName(filterValue);
  if (!filterKey) return true;
  return itemStudios.some((raw) => normalizeStudioName(raw) === filterKey);
}

function matchesStudioPortfolioQuery(targetKey: string, candidate: string): boolean {
  const candKey = normalizeStudioName(candidate);
  if (!targetKey || !candKey) return false;
  if (candKey === targetKey) return true;
  if (targetKey.length >= 4 && candKey.length >= 4) {
    const escapedTarget = targetKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedCand = candKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Word-boundary match allows "Universal" <-> "Universal Pictures" or "Fox" <-> "20th Century Fox" without matching "Ox"
    if (new RegExp(`(^|\\s)${escapedTarget}(\\s|$)`).test(candKey)) return true;
    if (new RegExp(`(^|\\s)${escapedCand}(\\s|$)`).test(targetKey)) {
      // Only treat shorter candidate as parent match when it is not a single generic word like "tv" or "studio"
      const generic = new Set(['tv', 'studio', 'studios', 'pictures', 'films', 'media', 'network', 'animation', 'productions']);
      if (!generic.has(candKey)) return true;
    }
  }
  return false;
}

export function buildStudioPortfolioSummary({
  studioName,
  animeEntries = [],
  comicsEntries = [],
  animeGroups = [],
  seriesGroups = [],
  movieGroups = [],
  animeMetadata = {},
  animeCoverCache = {},
  tmdbCoverCache = {},
  aliases = {},
  animeRatings = {},
}: {
  studioName: string;
  animeEntries?: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  animeGroups?: AnimeSeriesGroup[];
  seriesGroups?: AnimeSeriesGroup[];
  movieGroups?: AnimeSeriesGroup[];
  animeMetadata?: Record<string, AnimeSeriesMetadata>;
  animeCoverCache?: Record<string, AnimeCoverCacheItem>;
  tmdbCoverCache?: Record<string, TmdbCoverCacheItem>;
  aliases?: Record<string, string>;
  animeRatings?: Record<string, Record<string, number>>;
}): StudioPortfolioSummary {
  const normalizedKey = normalizeStudioName(studioName);
  const works: StudioPortfolioWork[] = [];
  const seenKeys = new Set<string>();
  const matchedAniListIds = new Set<number>();
  const relatedNameCounts = new Map<string, number>();

  const trackRelated = (names: string[]) => {
    for (const n of names) {
      const k = normalizeStudioName(n);
      if (k && k !== normalizedKey && matchesStudioPortfolioQuery(normalizedKey, n)) {
        relatedNameCounts.set(n, (relatedNameCounts.get(n) || 0) + 1);
      }
    }
  };

  // 1. AniList anime entries (includes both TV/OVA/ONA animes and anime movies)
  const entryById = new Map<number, LibraryEntry>();
  for (const entry of animeEntries) {
    if (!entry?.media?.id) continue;
    entryById.set(entry.media.id, entry);
    const studios = extractAniListStudioNames(entry.media, 10);
    if (!studios.some((s) => matchesStudioPortfolioQuery(normalizedKey, s))) continue;
    trackRelated(studios);
    matchedAniListIds.add(entry.media.id);
    const isMovie = String(entry.media.format || '').toUpperCase() === 'MOVIE';
    const key = `anilist:${entry.media.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const pubTotal = publishedAnimeCount(entry.media);
    const effStatus = resolveEffectiveAniListStatus({
      entryStatus: entry.status,
      entryProgress: entry.progress,
      effectiveProgress: entry.progress || 0,
      pubTotal,
      mediaStatus: entry.media.status,
    });
    const crit = getCriticalMean(animeRatings[String(entry.media.id)]);
    const personalScore = crit !== null && crit > 0 ? crit : entry.score > 0 ? entry.score : null;
    const latestTs = Number(entry.updatedAt) > 0 ? Number(entry.updatedAt) * 1000 : 0;
    works.push({
      key,
      kind: isMovie ? 'MOVIE' : 'ANIME',
      title: resolveMediaTitle(entry.media, aliases),
      year: entry.media.seasonYear || entry.media.startDate?.year || null,
      coverUrl: resolveCoverUrl(entry.media),
      completed: effStatus === 'COMPLETED',
      inProgress: effStatus === 'CURRENT' || effStatus === 'REPEATING',
      personalScore,
      publicScore: entry.media.averageScore != null ? entry.media.averageScore / 10 : null,
      latestActivityTs: latestTs,
      studios,
      roleLabel: isMovie ? 'Estúdio (filme)' : 'Estúdio',
      anilistId: entry.media.id,
    });
  }

  // 2. Streaming anime groups (dedupe against matched AniList IDs)
  for (const group of animeGroups) {
    const saved = animeMetadata[group.id];
    const cached = animeCoverCache[group.id];
    const linkedId = saved?.anilistId ?? (!cached?.unmatched ? cached?.id : undefined);
    if (linkedId && matchedAniListIds.has(linkedId)) continue;
    const linkedEntry = linkedId ? entryById.get(linkedId) : undefined;
    const studios = normalizeStudioList(
      [...(linkedEntry ? extractAniListStudioNames(linkedEntry.media, 8) : []), ...(cached?.studios || [])],
      10,
    );
    if (!studios.some((s) => matchesStudioPortfolioQuery(normalizedKey, s))) continue;
    trackRelated(studios);
    const key = `watch-anime:${group.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const title = resolveWatchGroupTitle(group, saved, linkedEntry?.media, cached, aliases);
    const latestTs = group.latestDate ? Date.parse(group.latestDate) || 0 : 0;
    const yearsArr = [...group.years].map(Number).filter((y) => Number.isFinite(y) && y > 0);
    const year = cached?.seasonYear || linkedEntry?.media?.seasonYear || (yearsArr.length ? Math.max(...yearsArr) : null);
    const rawCover = cached?.url || resolveCoverUrl(linkedEntry?.media) || null;
    const coverUrl = (isSafeHttpUrl(rawCover) ? rawCover : null) || getGroupLatestThumbnail(group.rows);
    const completed = saved?.userStatus === 'COMPLETED' || group.rows.every((r) => r.completed === true);
    const inProgress = !completed && group.rows.length > 0;
    works.push({
      key,
      kind: 'ANIME',
      title,
      year,
      coverUrl,
      completed,
      inProgress,
      personalScore: linkedId ? getCriticalMean(animeRatings[String(linkedId)]) : null,
      publicScore: cached?.averageScore != null ? cached.averageScore / 10 : null,
      latestActivityTs: latestTs,
      studios,
      roleLabel: 'Estúdio',
      seriesId: group.id,
      ...(linkedId ? { anilistId: linkedId } : {}),
    });
  }

  // 3. Series & Movies streaming groups using TMDb cached networks & studios
  const processTmdbGroups = (groups: AnimeSeriesGroup[], kind: 'TV' | 'MOVIE') => {
    for (const group of groups) {
      const saved = animeMetadata[group.id];
      const tc = tmdbCoverCache[group.id];
      const networks = Array.isArray(tc?.networks) ? tc.networks : [];
      const studios = Array.isArray(tc?.studios) ? tc.studios : [];
      const allNames = normalizeStudioList([...networks, ...studios], 12);
      if (!allNames.some((s) => matchesStudioPortfolioQuery(normalizedKey, s))) continue;
      trackRelated(allNames);
      const isNetworkMatch = networks.some((n) => matchesStudioPortfolioQuery(normalizedKey, n));
      const key = `${kind === 'TV' ? 'watch-tv' : 'watch-movie'}:${group.id}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const title =
        saved?.customTitle?.trim() ||
        tc?.ptTitle ||
        tc?.title ||
        resolveWatchGroupTitle(group, saved, null, undefined, aliases);
      const latestTs = group.latestDate ? Date.parse(group.latestDate) || 0 : 0;
      const yearsArr = [...group.years].map(Number).filter((y) => Number.isFinite(y) && y > 0);
      const year = tc?.year || (yearsArr.length ? Math.max(...yearsArr) : null);
      const completed =
        saved?.userStatus === 'COMPLETED' ||
        (kind === 'MOVIE'
          ? group.completeCount > 0 || group.rows.some((r) => r.completed === true)
          : group.rows.length > 0 && group.rows.every((r) => r.completed === true));
      const inProgress = !completed && group.rows.length > 0;
      works.push({
        key,
        kind,
        title,
        year,
        coverUrl:
          (isSafeHttpUrl(tc?.url) ? tc!.url : null) ||
          getGroupLatestThumbnail(group.rows),
        completed,
        inProgress,
        personalScore: null,
        publicScore: typeof tc?.voteAverage === 'number' && tc.voteAverage > 0 ? tc.voteAverage : null,
        latestActivityTs: latestTs,
        studios: allNames,
        roleLabel: isNetworkMatch ? 'Emissora' : 'Produtora',
        seriesId: group.id,
        ...(tc?.id ? { tmdbId: tc.id, tmdbMediaType: tc.mediaType || (kind === 'TV' ? 'tv' : 'movie') } : {}),
      });
    }
  };
  processTmdbGroups(seriesGroups, 'TV');
  processTmdbGroups(movieGroups, 'MOVIE');

  // 4. Comics matching publisher
  for (const comic of comicsEntries) {
    const pub = String(comic.publisher || '').trim();
    if (!pub || !matchesStudioPortfolioQuery(normalizedKey, pub)) continue;
    trackRelated([pub]);
    const key = `comic:${comic.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const total = comic.totalIssues && comic.totalIssues > 0 ? comic.totalIssues : null;
    const completed = comic.status === 'COMPLETED' || (total !== null && comic.issuesRead >= total);
    const inProgress = !completed && (comic.status === 'CURRENT' || comic.issuesRead > 0);
    works.push({
      key,
      kind: 'COMIC',
      title: comic.title,
      year: comic.year || null,
      coverUrl: isSafeHttpUrl(comic.coverUrl) ? comic.coverUrl : null,
      completed,
      inProgress,
      personalScore: typeof comic.rating === 'number' && comic.rating > 0 ? comic.rating : null,
      publicScore: null,
      latestActivityTs: comic.updatedAt ? Date.parse(comic.updatedAt) || 0 : 0,
      studios: [pub],
      roleLabel: 'Editora',
      comicId: comic.id,
    });
  }

  works.sort(
    (a, b) =>
      Number(b.completed) - Number(a.completed) ||
      (b.year || 0) - (a.year || 0) ||
      b.latestActivityTs - a.latestActivityTs ||
      a.title.localeCompare(b.title, 'pt-BR'),
  );

  const byKind: Record<StudioPortfolioMediaKind, number> = {
    ANIME: 0,
    TV: 0,
    MOVIE: 0,
    COMIC: 0,
  };
  let completedCount = 0;
  let inProgressCount = 0;
  let scoreSum = 0;
  let scoreCount = 0;
  for (const w of works) {
    byKind[w.kind] += 1;
    if (w.completed) completedCount += 1;
    else if (w.inProgress) inProgressCount += 1;
    if (typeof w.personalScore === 'number' && Number.isFinite(w.personalScore) && w.personalScore > 0) {
      scoreSum += w.personalScore;
      scoreCount += 1;
    }
  }

  return {
    name: studioName.trim(),
    normalizedKey,
    works,
    totalCount: works.length,
    completedCount,
    inProgressCount,
    avgPersonalScore: scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : null,
    byKind,
    relatedNames: [...relatedNameCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))
      .map(([n]) => n)
      .slice(0, 6),
  };
}




