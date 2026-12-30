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
	"餐饮":        "Food & Dining",
	"餐饮/早餐":     "Food & Dining/Breakfast",
	"餐饮/午餐":     "Food & Dining/Lunch",
	"餐饮/晚餐":     "Food & Dining/Dinner",
	"餐饮/买菜原料":   "Food & Dining/Groceries",
	"餐饮/油盐酱醋":   "Food & Dining/Groceries",
	"餐饮/零食":     "Food & Dining/Snacks",
	"交通":        "Transportation",
	"交通/公交":     "Transportation/Public Transit",
	"交通/地铁":     "Transportation/Public Transit",
	"交通/打车":     "Transportation/Taxi & Ride Share",
	"交通/加油":     "Transportation/Fuel",
	"交通/停车费":    "Transportation/Parking",
	"交通/保养维修":   "Transportation/Vehicle Maintenance",
	"交通/过路过桥":   "Transportation/Tolls",
	"购物":        "Shopping",
	"购物/服饰鞋包":   "Shopping/Clothing & Shoes",
	"购物/家具家纺":   "Shopping/Home Goods",
	"购物/家居百货":   "Shopping/Home Goods",
	"购物/电子数码":   "Shopping/Electronics",
	"购物/电器":     "Shopping/Electronics",
	"购物/化妆护肤":   "Shopping/Personal Care",
	"购物/宝宝用品":   "Shopping/Baby & Kids",
	"居家/美发美容":   "Shopping/Personal Care",
	"居家/住宿房租":   "Housing & Utilities/Rent or Mortgage",
	"居家/房款房贷":   "Housing & Utilities/Rent or Mortgage",
	"居家/水电燃气":   "Housing & Utilities/Utilities",
	"居家/手机电话":   "Housing & Utilities/Phone",
	"居家/物业":     "Housing & Utilities/Property Fees",
	"医教/住院费":    "Health/Medical",
	"医教/挂号门诊":   "Health/Medical",
	"医教/疫苗":     "Health/Medical",
	"医教/培训考试":   "Work & Study/Training",
	"娱乐":        "Life & Entertainment",
	"娱乐/电影":     "Life & Entertainment/Movies & Shows",
	"娱乐/歌舞演出":   "Life & Entertainment/Movies & Shows",
	"娱乐/旅游度假":   "Life & Entertainment/Travel",
	"娱乐/网游电玩":   "Life & Entertainment/Games",
	"娱乐/运动健身":   "Health/Fitness",
	"人情/慈善捐款":   "Finance & Giving/Charity",
	"人情/礼金红包":   "Shopping/Gifts",
	"餐饮/饮料水果":   "Food & Dining/Drinks & Fruit",
	"餐饮/夜宵":     "Food & Dining/Late-night Meals",
	"餐饮/餐饮其他":   "Food & Dining/Other Dining",
	"交通/交通其他":   "Transportation/Other Transportation",
	"交通/火车":     "Transportation/Rail Travel",
	"交通/租车":     "Transportation/Car Rental",
	"交通/飞机":     "Transportation/Air Travel",
	"交通/船舶":     "Transportation/Boat & Ferry Travel",
	"交通/罚款赔偿":   "Transportation/Fines & Compensation",
	"交通/车款车贷":   "Transportation/Vehicle Purchases & Loans",
	"交通/车险":     "Transportation/Vehicle Insurance",
	"交通/驾照费用":   "Transportation/Driver Licensing",
	"人情":        "Finance & Giving",
	"人情/人情其他":   "Finance & Giving/Other Giving",
	"人情/代付款":    "Finance & Giving/Payments for Others",
	"人情/孝敬":     "Finance & Giving/Family Support",
	"人情/物品":     "Finance & Giving/Gifts in Kind",
	"人情/请客":     "Finance & Giving/Social Meals",
	"医教":        "Health & Education",
	"医教/医教其他":   "Health & Education/Other Health & Education",
	"医教/个人防护":   "Health/Personal Protective Equipment",
	"医教/养生保健":   "Health/Wellness",
	"医教/办公用品":   "Work & Study/Office Supplies",
	"医教/医疗药品":   "Health/Pharmacy",
	"医教/域名、服务器": "Work & Study/Hosting & Domains",
	"医教/学杂教材":   "Work & Study/School Supplies & Textbooks",
	"医教/学费":     "Work & Study/Tuition",
	"医教/幼儿教育":   "Work & Study/Early Childhood Education",
	"娱乐/住宿费":    "Life & Entertainment/Travel Accommodation",
	"娱乐/彩票":     "Life & Entertainment/Lottery",
	"娱乐/戏剧交响":   "Life & Entertainment/Movies & Shows",
	"娱乐/景点门票":   "Life & Entertainment/Attractions",
	"娱乐/电视":     "Life & Entertainment/TV & Streaming",
	"娱乐/聚会玩乐":   "Life & Entertainment/Social Activities",
	"娱乐/茶酒咖啡":   "Food & Dining/Coffee & Drinks",
	"娱乐/娱乐其他":   "Life & Entertainment/Other Entertainment",
	"娱乐/二次元":    "Life & Entertainment/Anime & Comics",
	"娱乐/洗浴足浴":   "Life & Entertainment/Spa & Bathing",
	"娱乐/花鸟宠物":   "Life & Entertainment/Pets & Gardening",
	"居家":        "Housing & Utilities",
	"居家/会员费":    "Life & Entertainment/Subscriptions",
	"居家/婚庆摄影":   "Housing & Utilities/Weddings & Photography",
	"居家/家政服务":   "Housing & Utilities/Household Services",
	"居家/快递邮政":   "Housing & Utilities/Postage & Delivery",
	"居家/日用百货":   "Shopping/Home Goods",
	"居家/材料建材":   "Housing & Utilities/Building Materials",
	"居家/漏记款":    "Finance & Giving/Expense Adjustments",
	"居家/生活其他":   "Housing & Utilities/Other Household Expenses",
	"居家/生活费":    "Housing & Utilities/Household Living Expenses",
	"居家/电脑宽带":   "Housing & Utilities/Internet",
	"居家/税费手续费":  "Finance & Giving/Taxes & Fees",
	"居家/保险费":    "Housing & Utilities/Household Insurance",
	"投资":        "Investment Expenses",
	"投资/会议":     "Work & Study/Conferences",
	"投资/保险":     "Investment Expenses/Investment Insurance",
	"投资/出资":     "Investment Expenses/Investment Contributions",
	"投资/利息支出":   "Finance & Giving/Interest Paid",
	"投资/手续费":    "Finance & Giving/Bank Fees",
	"投资/投资其他":   "Investment Expenses/Other Investment Expenses",
	"投资/投资贷款":   "Investment Expenses/Investment Loans",
	"投资/外汇":     "Investment Expenses/Foreign Exchange",
	"购物/DIY":    "Shopping/DIY Supplies",
	"购物/会员":     "Life & Entertainment/Subscriptions",
	"购物/体育用品":   "Shopping/Sporting Goods",
	"购物/保健用品":   "Health/Wellness Supplies",
	"购物/报刊书籍":   "Work & Study/Books",
	"购物/摄影文印":   "Shopping/Photo & Printing",
	"购物/文具玩具":   "Shopping/Stationery & Toys",
	"购物/正版软件":   "Shopping/Software",
	"购物/珠宝首饰":   "Shopping/Jewelry",
	"购物/购物其他":   "Shopping/Other Shopping",
	"购物/烟酒":     "Shopping/Tobacco & Alcohol",
	"团购":        "Shopping/Group Purchases",
	"报销垫付":      "Finance & Giving/Reimbursable Advances",
	"生意":        "Business Expenses",
	"生意/交通运输":   "Business Expenses/Transportation",
	"生意/会务费":    "Business Expenses/Meeting & Event Expenses",
	"生意/办公费用":   "Business Expenses/Office Expenses",
	"生意/材料辅料":   "Business Expenses/Materials & Supplies",
	"生意/注册登记":   "Business Expenses/Registration Fees",
	"生意/运营费":    "Business Expenses/Operating Expenses",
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
	"代理":   "Work Income/Commissions",
	"余额宝":  "Investment Income/Interest",
	"出差补助": "Work Income/Travel Allowance",
	"劳务费":  "Work Income/Freelance",
	"兼职外快": "Work Income/Freelance",
	"基金":   "Investment Income/Fund Income",
	"彩票":   "Other Income/Lottery Winnings",
	"漏记款":  "Other Income/Income Adjustments",
	"租金":   "Other Income/Rental Income",
	"返现":   "Other Income/Cashback",
	"变卖":   "Other Income/Sales of Personal Items",
	"福利补贴": "Work Income/Benefits",
	"股票":   "Investment Income/Stock Income",
	"营业收入": "Work Income/Business Revenue",
	"销售款":  "Work Income/Sales Revenue",
	"赔付款":  "Other Income/Compensation",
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
