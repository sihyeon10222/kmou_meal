import type { FoodRole } from './food-library.js';

/**
 * Which dish of a meal people come for, 1 first. The first dish in this order is the main dish and the next ones stand
 * beside it. The order of the menu itself decides only between equals: the cafeterias often write the rice ball or the
 * noodle soup above the ribs. The operator settled the order on 2026-12-30.
 */
export const DISH_RANK = {
  /** A soup that is the whole meal: 마라탕, 짬뽕, 라멘, 쌀국수, 돼지국밥, 감자탕, 삼계탕, 갈비탕. */
  feastSoup: 1,
  /** Meat braised, stir-fried or grilled, and spicy seafood stir-fries: 갈비찜, 제육볶음, 불고기, 찜닭, 닭볶음탕, 폭립, 아귀찜. */
  meat: 2,
  /** Cutlets, chicken and sweet-and-sour pork: 돈까스, 생선까스, 닭강정, 탕수육. */
  fried: 3,
  /** A meal in one bowl or roll: rice, plain noodles, bread, porridge: 비빔밥, 카레라이스, 수제비, 우동, 샌드위치. */
  bowl: 4,
  /** Chicken to nibble beside a bowl: 닭꼬치, 치킨텐더, 버팔로윙, 지파이, 팝콘치킨. */
  bites: 5,
  /** 김치찌개, 부대찌개, 육개장, 콩나물해장국. */
  stew: 6,
  /** Stir-fried or grilled sausages: a side dish by name, but what people take before the fish. */
  sausage: 7,
  /** Fish grilled or simmered: 고등어구이, 갈치조림, 코다리강정. */
  fish: 8,
  /** Rice cooked with vegetables: 콩나물밥, 곤드레나물밥. */
  vegetableRice: 9,
  /** 된장찌개 and 청국장, which come with the fish rather than the other way round. */
  soybeanStew: 10,
  /** Rice-cake and dumpling soups, whose names end like a clear soup's. */
  thickSoup: 11,
  tteokbokki: 12,
  /** Street food and what is fried or rolled beside a meal: 주먹밥, 새우튀김, 김치전, 핫도그. */
  snack: 13,
  /** A side dish or light broth with some substance: 계란찜, 동그랑땡, 어묵탕. */
  hearty: 14,
  clearSoup: 15,
  /** Plain bread, sweets and salads. */
  extra: 16,
  /** Greens and pickles: shown only when a menu has nothing else. */
  light: 17,
} as const;
/** The last rank worth a picture beside a main dish. */
export const LAST_SIDE_RANK = DISH_RANK.hearty;

/** Korean names end in the dish, so the end of the name decides: "감자탕수제비" is a 수제비, "고등어카레구이" a 구이. First match wins. */
const MAIN_DISHES: readonly (readonly [RegExp, number])[] = [
  // Exceptions to the endings below. Sliced bread stands beside a Korean breakfast for whoever wants it.
  [/^(셀프)?토스트$/u, DISH_RANK.extra],
  [/(불고기전|너비아니전|떡갈비전|꽃빵|아귀찜|아귀콩나물찜|해물찜|장어구이|장어양념구이)$/u, DISH_RANK.meat],
  [/(주먹밥|김밥|삼각|밥버거|유부|유부초밥|무스비|두부까스|두부강정|두부스테이크|볼카츠)$/u, DISH_RANK.snack],
  [/(마라탕|마라탕면|짬뽕|짬뽕탕|짬뽕밥|라멘|쌀국수|탄탄면|탄탄멘|우육면|완탕면|고기국수|(돼지|순대|고기|한우|수육|내장|머리)국밥|감자탕|삼계탕|반계탕|갈비탕|백숙|닭한마리|오리탕|뼈해장국|뼈다귀해장국)$/u, DISH_RANK.feastSoup],
  [/(닭꼬치|닭강정꼬치|텐더|텐더스틱|윙|윙스틱|지파이|팝콘치킨|한입치킨)$/u, DISH_RANK.bites],
  [/(까스|가스|카츠|커틀릿|치킨|통닭|파닭|가라아게|닭튀김|닭고기튀김|닭모래집튀김|돼지고기튀김|탕수육|탕수|깐풍기|유린기|꿔바로우|라조기|멘보샤|크림새우|깐쇼새우|피쉬앤칩스|후라이드|김피탕|치킨난반)$/u, DISH_RANK.fried],
  [/(콩나물밥|나물밥|곤드레밥|시래기밥|무밥|가지밥|버섯밥)$/u, DISH_RANK.vegetableRice],
  [/(밥|라이스|카레|커리|난|국수|면|우동|소바|파스타|스파게티|나폴리탄|뇨끼|리조또|그라탕|라자냐|수제비|짜장|죽|곰탕|설렁탕|추어탕|누룽지탕|팟타이|나시고랭|필라프|분짜|포케|로코모코|도시락|마파두부|샌드위치|토스트|버거|에그머핀|블랙번에그|크라상|몬테크리스토|파니니|치킨롤|브렉퍼스트|피자|타코|부리또|퀘사디아|월남쌈|.동)$/u, DISH_RANK.bowl],
  // Fried kimchi with a little tuna or ham is a side dish.
  [/(^|참치|햄|스팸)김치볶음$/u, DISH_RANK.hearty],
  [/(된장찌개|청국장|청국장찌개)$/u, DISH_RANK.soybeanStew],
  [/(찌개|전골|짜글이|해장국|스튜|나베|스키야키|샤브|샤브샤브)$/u, DISH_RANK.stew],
  [/(떡볶이|떡볶음|라볶이|우동볶이|김떡순)$/u, DISH_RANK.tteokbokki],
  [/(튀김|전|장떡|빈대떡|부침|전병|만두|춘권|딤섬|순대|핫도그|핫바|너겟|고로케|타코야끼|오코노미야끼|꼬치|산적|회오리감자|두부김치)$/u, DISH_RANK.snack],
  [/(빵|도넛|케이크|케익|와플|머핀|호떡|츄러스|약과|요거트|샐러드)$/u, DISH_RANK.extra],
  [/(고등어|삼치|갈치|꽁치|가자미|코다리|조기|황태|동태|명태|임연수|적어|민어|볼락|아귀|가오리|연어).*(구이|조림|강정|찜|데리야끼)$/u, DISH_RANK.fish],
  [/강정$/u, DISH_RANK.fried],
];
const THICK_SOUP = /(떡국|만둣국|만두국)$/u, CLEAR_SOUP = /국$/u;
const STEW = /(찌개|탕|개장|짜글이|전골|청국장)$/u, LIGHT_BROTH = /(어묵탕|어묵매운탕|홍합탕|조개탕|재첩탕|바지락탕|순두부탕|계란탕|완자탕|새우탕)$/u;
const HEARTY_SIDE = /(잡채|만두|비엔나|소시지|소세지|스팸|햄|장조림|오믈렛|스크램블|계란찜|계란말이|계란볶음|달걀볶음|콘치즈|미트볼|두부조림|두부구이|동그랑땡|완자|튀김|맛탕|치즈스틱|치즈볼|어묵(볶음|조림|.*찜)|골뱅이|쫄면무침|꼬막무침|해[쉬시]브라운|전$)/u;
/** Whole-meat dishes named after the cut or the pot. */
const MEAT_NAME = /(삼겹살|목살|훈제오리|오리훈제|콩불|불닭|수육|수백|편육|보쌈|족발|폭립|폭찹|도리탕|볶음탕|너비아니|함박|두루치기|주물럭|불백|샹궈|찜닭|닭찜)$/u;
/** "비엔나소시지볶음", "칼집소시지구이"; the pink fish sausage and what only holds some are ordinary side dishes. */
const SAUSAGE = /^(?!.*(분홍|메추리|계란|달걀|두부|어묵)).*(비엔나|소시지|소세지|후랑크|프랑크).*(볶음|구이|조림)$/u;
/** "미니우동" is a small bowl beside the meal: below every full one-bowl meal, above a stew. */
const SMALL = /^미니/u;

const brothRank = (name: string) => !STEW.test(name) ? DISH_RANK.clearSoup : LIGHT_BROTH.test(name) ? DISH_RANK.hearty
  : /(된장찌개|청국장)/u.test(name) ? DISH_RANK.soybeanStew : DISH_RANK.stew;
const mainDishRank = (name: string) => MAIN_DISHES.find(([ending]) => ending.test(name))?.[1];

/**
 * `key` is the menu name without spaces and symbols; `picture` the name of the dish its picture shows, for names that
 * say nothing ("순한마라탕" does, "폭립" does not). A main dish neither name places is taken for meat.
 */
export function dishRank(key: string, picture: string, role: FoodRole): number {
  if (role === 'main') {
    const rank = mainDishRank(key) ?? (THICK_SOUP.test(key) ? DISH_RANK.thickSoup : CLEAR_SOUP.test(key) ? DISH_RANK.clearSoup
      // A drawn dish carries no role: a 탕 without meat in its name is a soup.
      : mainDishRank(picture) ?? (STEW.test(picture) && !MEAT_NAME.test(picture) ? brothRank(picture) : DISH_RANK.meat));
    return SMALL.test(key) ? Math.max(rank, DISH_RANK.bowl) + .5 : rank;
  }
  if (CLEAR_SOUP.test(key)) return DISH_RANK.clearSoup;
  if (role === 'side' && SAUSAGE.test(key)) return DISH_RANK.sausage;
  if (role === 'side') return HEARTY_SIDE.test(picture) ? DISH_RANK.hearty : DISH_RANK.light;
  return brothRank(picture);
}

/** Noodles that are no meal of the day: a cup from the shelf, or what goes into a soup. */
const LOOSE_NOODLES = /(컵라면|컵면|당면|소면|사리면)$/u;
/** Of the rice, only what comes with something on it: "강황밥" and "영양밥" stand for the plain rice of the day. */
const PLAIN_RICE = /(?<!덮|비빔|볶음|국|짬뽕|쌈|초|솥|알)밥$/u;
/** Small sides that hold meat or squid too, so the ingredient says nothing. */
const SMALL_DISH = /(장조림|메추리알|계란|달걀|완자|볼조림|어묵|햄|소시지|소세지|후랑크|두부|떡강정|소떡|만두|잡채)/u;
const MEAT = /(돈육|돈목살|돈사태|돈갈비|돈삼겹|돈등심|돼지|삼겹|목살|항정|제육|제욱|소고기|쇠고기|한우|소불|우삼겹|차돌|사태|닭|치킨|장각|오리|갈비|불고기|함박|떡갈비|보쌈|족발|수육|바베큐|스테이크|등뼈|오징어|낙지|주꾸미|쭈꾸미|곱창|막창|아귀|장어)/u;
const FISH = /(고등어|삼치|갈치|꽁치|가자미|코다리|조기|황태|동태|명태|임연수|적어|민어|볼락)/u;
const COOKED = /(볶음|구이|찜|조림|강정|불고기|갈비|제육|스테이크|바베큐|말이|데리야끼)$/u;

/**
 * The rank of a dish by its name alone, so that a new menu is not passed over for a lesser one that happens to have a
 * picture. It goes by the ending, then by the ingredient and the way it is cooked: "오리백불고기" is meat though nobody
 * listed it. Undefined when the name is no main dish or says too little.
 */
export function guessRank(key: string): number | undefined {
  if (LOOSE_NOODLES.test(key) || PLAIN_RICE.test(key)) return undefined;
  const rank = mainDishRank(key) ?? (CLEAR_SOUP.test(key) ? undefined : MEAT_NAME.test(key) ? DISH_RANK.meat : /(개장|매운탕)$/u.test(key) ? DISH_RANK.stew
    : !COOKED.test(key) || SMALL_DISH.test(key) ? undefined
      : FISH.test(key) ? DISH_RANK.fish : MEAT.test(key) ? DISH_RANK.meat : undefined);
  if (rank === undefined || rank > DISH_RANK.fish) return undefined;
  return SMALL.test(key) ? Math.max(rank, DISH_RANK.bowl) + .5 : rank;
}

/**
 * What may follow a listed dish inside a longer name. Every such name since 2008 went on with a way to cook it or with
 * more food (`미트볼케찹조림`, `호박수제비국`). After any other word, as in `붕어빵 아저씨` or `떡볶이 결승전`, the name does not settle
 * it and the AI is asked. Syllables that also end other words, such as 전 and 국, count only when they are all that follows.
 */
const AFTER_DISH = new RegExp(`^(국|전|탕|찜|죽|밥|면|빵|떡|무|바|개|음|쨈|잼|D|st|사리|무료제공|\\d+)$|(${[
  '볶음음?|떡볶음|복음|구이|오븐구이|조림|튀김|부침개?|무침|버무리|절임|장아찌|나물|겉절이|김치|초회|숙회|육회|초집|냉채|잡채|맛탕|범벅|강정|찌개|찌게|전골|두루치기|탕찜',
  '샐러드|셀러드|드레싱|양념장|타르|머스타드|소스|덮밥|비빔밥|볶음밥|컵밥|국밥|차조밥|김밥|삼각|주먹밥|도시락|반상|정식|세트|플래터|플레이트|콤보|곱빼기',
  '도너츠|도넛|케이크|케익|쿠키|푸딩|브[륄릘]레|바게트|토스트|샌드위치|버거|피자|또띠아|부리또|파스타|스파게티|그라탕|리조또|라면|쫄면|냉면|우동|국수|수제비|만두|육전|계란전|야채전|김치전',
  '김발이|계란말이|꼬치|스틱|커틀렛|까스|가스|카츠|탕수육|고기|치즈|토테이토|포테이토|감자|고구마|딸기|토마토|씨리얼바?|시리얼|콘후레이크|스프|수프|스튜',
].join('|')})$`, 'u');
export const followsDish = (rest: string): boolean => rest === '' || AFTER_DISH.test(rest);
