import { shuffle, type Rng } from './rng';

/** Quick Quiz: five questions a round from one category. The first option is the answer. */
export const QUIZ_CATEGORIES = {
  food: 'Food and restaurants',
  movies: 'Movies and entertainment',
  sports: 'Sports',
  general: 'General knowledge',
  facts: 'Interesting facts',
} as const;
export type QuizCategory = keyof typeof QUIZ_CATEGORIES;
export const ROUND = 5;

type Raw = readonly [question: string, answer: string, ...others: string[]];

const BANK: Record<QuizCategory, readonly Raw[]> = {
  food: [
    ['Paneer is made by curdling what?', 'Milk', 'Coconut water', 'Soy beans', 'Rice flour'],
    ['Which spice makes haldi doodh yellow?', 'Turmeric', 'Saffron', 'Cumin', 'Fenugreek'],
    ['How is idli cooked?', 'Steamed', 'Deep fried', 'Baked', 'Grilled'],
    ['Ghee is a form of what?', 'Clarified butter', 'Cream cheese', 'Coconut oil', 'Yoghurt'],
    ['Saffron comes from which part of the crocus flower?', 'Stigma', 'Petal', 'Root', 'Leaf'],
    ['Sushi comes from which country?', 'Japan', 'Thailand', 'China', 'Korea'],
    ['Guacamole is made mainly from what?', 'Avocado', 'Peas', 'Spinach', 'Green chilli'],
    ['Marzipan is made mainly from which nut?', 'Almond', 'Cashew', 'Peanut', 'Walnut'],
    ['Which of these is a rice-and-lentil crêpe?', 'Dosa', 'Naan', 'Kulcha', 'Bhatura'],
    [
      'Traditional mozzarella is made from the milk of which animal?',
      'Water buffalo',
      'Goat',
      'Sheep',
      'Camel',
    ],
  ],
  movies: [
    [
      'Which film won the first Academy Award for Best Picture?',
      'Wings',
      'Casablanca',
      'Gone with the Wind',
      'Metropolis',
    ],
    [
      'Which song from RRR won the Oscar for Best Original Song?',
      'Naatu Naatu',
      'Dosti',
      'Komuram Bheemudo',
      'Etthara Jenda',
    ],
    [
      'Who directed Jurassic Park (1993)?',
      'Steven Spielberg',
      'James Cameron',
      'George Lucas',
      'Ridley Scott',
    ],
    ['Which studio made Toy Story (1995)?', 'Pixar', 'DreamWorks', 'Studio Ghibli', 'Aardman'],
    [
      "What was Satyajit Ray's first film?",
      'Pather Panchali',
      'Charulata',
      'Jalsaghar',
      'Aparajito',
    ],
    [
      'The Hindi film industry called Bollywood is based in which city?',
      'Mumbai',
      'Delhi',
      'Kolkata',
      'Hyderabad',
    ],
    [
      "What is Charlie Chaplin's best-known character called?",
      'The Tramp',
      'The Kid',
      'The Clown',
      'The Baron',
    ],
    [
      'Lagaan was nominated for an Oscar in which category?',
      'Foreign Language Film',
      'Best Picture',
      'Best Director',
      'Best Score',
    ],
  ],
  sports: [
    ['How many players does a cricket team have on the field?', '11', '9', '10', '12'],
    ['How many players does a basketball team have on court?', '5', '6', '7', '4'],
    [
      'Who won the first Cricket World Cup in 1975?',
      'West Indies',
      'Australia',
      'England',
      'India',
    ],
    [
      'In which year did India first win the men’s Cricket World Cup?',
      '1983',
      '1987',
      '1975',
      '2011',
    ],
    ['In tennis, what is a score of zero called?', 'Love', 'Nil', 'Duck', 'Blank'],
    ['How many rings are on the Olympic flag?', '5', '4', '6', '7'],
    ['Which sport uses a shuttlecock?', 'Badminton', 'Squash', 'Table tennis', 'Volleyball'],
    ['How long is a marathon?', '42.195 km', '40 km', '21.1 km', '50 km'],
    ['Which city hosted the 2010 Commonwealth Games?', 'Delhi', 'Mumbai', 'Glasgow', 'Melbourne'],
  ],
  general: [
    ['What is the capital of Australia?', 'Canberra', 'Sydney', 'Melbourne', 'Perth'],
    ['Which is the largest planet in our solar system?', 'Jupiter', 'Saturn', 'Neptune', 'Earth'],
    ['What is the chemical symbol for gold?', 'Au', 'Ag', 'Gd', 'Go'],
    [
      "Who wrote India's national anthem?",
      'Rabindranath Tagore',
      'Bankim Chandra Chatterjee',
      'Sarojini Naidu',
      'Muhammad Iqbal',
    ],
    ['At sea level, water boils at what temperature?', '100 °C', '90 °C', '110 °C', '80 °C'],
    ['What is the national animal of India?', 'Tiger', 'Lion', 'Elephant', 'Peacock'],
    ['What is the smallest prime number?', '2', '1', '3', '0'],
    ['How many continents are there by the usual count?', '7', '5', '6', '8'],
  ],
  facts: [
    ['How many hearts does an octopus have?', '3', '1', '2', '8'],
    ['Botanically, a banana is a kind of what?', 'Berry', 'Nut', 'Root', 'Seed pod'],
    ['What is the hardest natural substance?', 'Diamond', 'Granite', 'Quartz', 'Iron'],
    ['How many bones does an adult human have?', '206', '186', '226', '256'],
    ['Which bird can fly backwards?', 'Hummingbird', 'Sparrow', 'Eagle', 'Kingfisher'],
    ['Which planet is called the Red Planet?', 'Mars', 'Venus', 'Mercury', 'Jupiter'],
    ['Sound travels fastest through which of these?', 'Steel', 'Water', 'Air', 'A vacuum'],
    ['Which planet has the shortest day?', 'Jupiter', 'Mercury', 'Earth', 'Venus'],
  ],
};

export type QuizQuestion = { question: string; options: string[]; answer: string };

export function quizRound(category: QuizCategory, rng: Rng): QuizQuestion[] {
  return shuffle(BANK[category], rng)
    .slice(0, ROUND)
    .map(([question, answer, ...others]) => ({
      question,
      answer,
      options: shuffle([answer, ...others], rng),
    }));
}

export const bankSize = (c: QuizCategory) => BANK[c].length;
export const bankOf = (c: QuizCategory) => BANK[c];
