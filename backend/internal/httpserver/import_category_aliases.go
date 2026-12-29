package httpserver

import (
	"strings"

	"github.com/Laisky/Accounting/backend/internal/ledger"
)

// Explicit Wacai category aliases, constrained by complete source hierarchy and
// transaction direction. These are classification equivalents/subtypes of the
// destination, not translations of arbitrary words or user-defined categories.
// The original source category remains in each imported entry's provenance.
var wacaiExpenseCategoryAliases = map[string]string{
	"餐饮":      "Food & Dining",
	"餐饮/早餐":   "Food & Dining/Breakfast",
	"餐饮/午餐":   "Food & Dining/Lunch",
	"餐饮/晚餐":   "Food & Dining/Dinner",
	"餐饮/买菜原料": "Food & Dining/Groceries",
	"餐饮/油盐酱醋": "Food & Dining/Groceries",
	"餐饮/零食":   "Food & Dining/Snacks",
	"交通":      "Transportation",
	"交通/公交":   "Transportation/Public Transit",
	"交通/地铁":   "Transportation/Public Transit",
	"交通/打车":   "Transportation/Taxi & Ride Share",
	"交通/加油":   "Transportation/Fuel",
	"交通/停车费":  "Transportation/Parking",
	"交通/保养维修": "Transportation/Vehicle Maintenance",
	"交通/过路过桥": "Transportation/Tolls",
	"购物":      "Shopping",
	"购物/服饰鞋包": "Shopping/Clothing & Shoes",
	"购物/家具家纺": "Shopping/Home Goods",
	"购物/家居百货": "Shopping/Home Goods",
	"购物/电子数码": "Shopping/Electronics",
	"购物/电器":   "Shopping/Electronics",
	"购物/化妆护肤": "Shopping/Personal Care",
	"购物/宝宝用品": "Shopping/Baby & Kids",
	"居家/美发美容": "Shopping/Personal Care",
	"居家/住宿房租": "Housing & Utilities/Rent or Mortgage",
	"居家/房款房贷": "Housing & Utilities/Rent or Mortgage",
	"居家/水电燃气": "Housing & Utilities/Utilities",
	"居家/手机电话": "Housing & Utilities/Phone",
	"居家/物业":   "Housing & Utilities/Property Fees",
	"医教/住院费":  "Health/Medical",
	"医教/挂号门诊": "Health/Medical",
	"医教/疫苗":   "Health/Medical",
	"医教/培训考试": "Work & Study/Training",
	"娱乐":      "Life & Entertainment",
	"娱乐/电影":   "Life & Entertainment/Movies & Shows",
	"娱乐/歌舞演出": "Life & Entertainment/Movies & Shows",
	"娱乐/旅游度假": "Life & Entertainment/Travel",
	"娱乐/网游电玩": "Life & Entertainment/Games",
	"娱乐/运动健身": "Health/Fitness",
	"人情/慈善捐款": "Finance & Giving/Charity",
	"人情/礼金红包": "Shopping/Gifts",
}

// Flat English exports also reuse unambiguous built-in leaf identities.
// Ambiguous broad labels (e.g. Insurance, Travel, Interest) are intentionally
// not guessed across unrelated parent categories.
var wacaiEnglishExpenseAliases = map[string]string{
	"breakfast":           "Food & Dining/Breakfast",
	"lunch":               "Food & Dining/Lunch",
	"dinner":              "Food & Dining/Dinner",
	"coffee & drinks":     "Food & Dining/Coffee & Drinks",
	"groceries":           "Food & Dining/Groceries",
	"snacks":              "Food & Dining/Snacks",
	"public transit":      "Transportation/Public Transit",
	"taxi & ride share":   "Transportation/Taxi & Ride Share",
	"fuel":                "Transportation/Fuel",
	"parking":             "Transportation/Parking",
	"vehicle maintenance": "Transportation/Vehicle Maintenance",
	"tolls":               "Transportation/Tolls",
	"clothing & shoes":    "Shopping/Clothing & Shoes",
	"home goods":          "Shopping/Home Goods",
	"electronics":         "Shopping/Electronics",
	"gifts":               "Shopping/Gifts",
	"personal care":       "Shopping/Personal Care",
	"baby & kids":         "Shopping/Baby & Kids",
	"rent or mortgage":    "Housing & Utilities/Rent or Mortgage",
	"utilities":           "Housing & Utilities/Utilities",
	"internet":            "Housing & Utilities/Internet",
	"phone":               "Housing & Utilities/Phone",
	"property fees":       "Housing & Utilities/Property Fees",
	"medical":             "Health/Medical",
	"pharmacy":            "Health/Pharmacy",
	"fitness":             "Health/Fitness",
	"movies & shows":      "Life & Entertainment/Movies & Shows",
	"games":               "Life & Entertainment/Games",
	"hobbies":             "Life & Entertainment/Hobbies",
	"office supplies":     "Work & Study/Office Supplies",
	"business travel":     "Work & Study/Business Travel",
	"bank fees":           "Finance & Giving/Bank Fees",
	"interest paid":       "Finance & Giving/Interest Paid",
	"taxes":               "Finance & Giving/Taxes",
	"charity":             "Finance & Giving/Charity",
}

var wacaiEnglishIncomeAliases = map[string]string{
	"salary":         "Work Income/Salary",
	"bonus":          "Work Income/Bonus",
	"freelance":      "Work Income/Freelance",
	"reimbursement":  "Work Income/Reimbursement",
	"dividends":      "Investment Income/Dividends",
	"capital gains":  "Investment Income/Capital Gains",
	"gifts received": "Other Income/Gifts Received",
	"refunds":        "Other Income/Refunds",
	"cashback":       "Other Income/Cashback",
}

var wacaiIncomeCategoryAliases = map[string]string{
	"工资薪水": "Work Income/Salary",
	"奖金":   "Work Income/Bonus",
	"报销款":  "Work Income/Reimbursement",
	"分红":   "Investment Income/Dividends",
	"利息":   "Investment Income/Interest",
	"投资":   "Investment Income",
	"礼金":   "Other Income/Gifts Received",
	"红包":   "Other Income/Gifts Received",
	"退款返款": "Other Income/Refunds",
	"其他":   "Other Income/Other Income",
}

// wacaiCategoryPath chooses a destination only if the canonical active path
// already exists. An explicit source-path category created by a ledger user
// always takes precedence, even if its name resembles a known Wacai label.
// Previously imported source aliases may converge for future records, but no
// existing entries or categories are rewritten.
//
// If only a known top-level parent is equivalent, keep the unmapped source
// child separate beneath that parent. A missing or archived canonical target
// never causes a replacement "canonical" category to be silently recreated.
func wacaiCategoryPath(categories []ledger.Category, sourcePath string, direction ledger.CategoryDirection) string {
	parts := splitWacaiCategoryPath(sourcePath)
	source := strings.Join(parts, "/")
	if len(parts) == 0 {
		return source
	}
	exact := categoryIDByPathDirection(categories, source, direction)
	if exact != "" {
		for _, category := range categories {
			if category.ID == exact && category.RawSourceName == "" {
				return source
			}
		}
	}
	aliases := wacaiExpenseCategoryAliases
	english := wacaiEnglishExpenseAliases
	if direction == ledger.CategoryDirectionIncome {
		aliases = wacaiIncomeCategoryAliases
		english = wacaiEnglishIncomeAliases
	}
	target := aliases[source]
	if target == "" {
		target = english[strings.ToLower(source)]
	}
	if target != "" &&
		categoryIDByPathDirection(categories, target, direction) != "" {
		return target
	}
	if exact != "" {
		return source
	}
	// Keep distinct custom children; do not infer a leaf from wording alone.
	// A user-created source root is also authoritative and must remain intact.
	if len(parts) > 1 && categoryIDByPathDirection(categories, parts[0], direction) == "" {
		if target := aliases[parts[0]]; target != "" &&
			categoryIDByPathDirection(categories, target, direction) != "" {
			return target + "/" + strings.Join(parts[1:], "/")
		}
	}
	return source
}
