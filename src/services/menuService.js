// Menu topik dan saran pertanyaan awal.
import { suggestionLimit } from '../config.js';
import { findCategoriesWithQuestions, findPopularFaqs } from '../repositories/faqRepository.js';

export function getMenu(db) {
  return { categories: findCategoriesWithQuestions(db), popular: findPopularFaqs(db, suggestionLimit + 1) };
}
