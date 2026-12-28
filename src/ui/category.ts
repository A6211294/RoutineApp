import { CATEGORIES, type Category } from '../core/types';

/** 分類顏色固定對應，不因篩選而改變 */
export const catVar = (c: Category) => `var(--cat-${CATEGORIES.indexOf(c) + 1})`;
