package ledger

import "time"

const (
	defaultBookID = "book-household"
	defaultUserID = "user-owner"
)

// SeedData contains data used to initialize an in-memory ledger store.
type SeedData struct {
	Books      []Book
	Subjects   []BookSubject
	Members    []BookMember
	Categories []Category
	Groups     []AccountGroup
	Accounts   []Account
	Entries    []Entry
	Rates      []ExchangeRate
}

// DemoSeedData returns deterministic demo data for local development and tests.
func DemoSeedData() SeedData {
	now := time.Date(2026, 7, 1, 0, 0, 0, 0, time.UTC)

	book := Book{
		ID:                defaultBookID,
		OwnerUserID:       defaultUserID,
		Name:              "Household",
		ReportingCurrency: "USD",
		CreatedAt:         now,
		UpdatedAt:         now,
	}

	return SeedData{
		Books: []Book{book},
		Members: []BookMember{
			{
				BookID:      book.ID,
				UserID:      defaultUserID,
				Role:        RoleOwner,
				DisplayName: "Owner",
				CreatedAt:   now,
				UpdatedAt:   now,
			},
			{
				BookID:      book.ID,
				UserID:      "user-member",
				Role:        RoleMember,
				DisplayName: "Member",
				CreatedAt:   now,
				UpdatedAt:   now,
			},
			{
				BookID:      book.ID,
				UserID:      "user-admin",
				Role:        RoleAdministrator,
				DisplayName: "Administrator",
				CreatedAt:   now,
				UpdatedAt:   now,
			},
			{
				BookID:      book.ID,
				UserID:      "user-viewer",
				Role:        RoleViewer,
				DisplayName: "Viewer",
				CreatedAt:   now,
				UpdatedAt:   now,
			},
		},
		Categories: defaultBookCategories(book.ID, now, func(key string) string { return "cat-" + key }),
		Groups: []AccountGroup{
			{
				ID:        "group-cash",
				UserID:    defaultUserID,
				Name:      "Cash",
				SortOrder: 10,
				CreatedAt: now,
				UpdatedAt: now,
			},
			{
				ID:        "group-cards",
				UserID:    "user-member",
				Name:      "Cards",
				SortOrder: 20,
				CreatedAt: now,
				UpdatedAt: now,
			},
		},
		Accounts: []Account{
			{
				ID:             "acct-cash",
				UserID:         defaultUserID,
				GroupID:        "group-cash",
				Name:           "Cash",
				Type:           AccountTypeCash,
				Currency:       "USD",
				OpeningBalance: 0,
				CreatedAt:      now,
				UpdatedAt:      now,
			},
			{
				ID:             "acct-shared-card",
				UserID:         "user-member",
				GroupID:        "group-cards",
				Name:           "Shared card",
				Type:           AccountTypeCreditCard,
				Currency:       "USD",
				SharedBookIDs:  []string{book.ID},
				OpeningBalance: 0,
				CreatedAt:      now,
				UpdatedAt:      now,
			},
		},
		Rates: defaultExchangeRates(now),
		Entries: []Entry{
			{
				ID:                    "019017f6-d300-7cc7-8d6d-5f73391f9bb1",
				BookID:                book.ID,
				CreatorUserID:         defaultUserID,
				Type:                  EntryTypeIncome,
				AccountID:             "acct-cash",
				CategoryID:            "cat-income-work-salary",
				AmountCents:           0,
				TransactionCurrency:   "USD",
				AccountCurrency:       "USD",
				BookReportingCurrency: "USD",
				OccurredAt:            now,
				Note:                  "Opening balance",
				CreatedAt:             now,
				UpdatedAt:             now,
			},
		},
	}
}

type defaultCategorySpec struct {
	key       string
	parentKey string
	name      string
	direction CategoryDirection
	sortOrder int
}

var defaultCategorySpecs = []defaultCategorySpec{
	{key: "expense-food", name: "Food & Dining", direction: CategoryDirectionExpense, sortOrder: 100},
	{key: "expense-food-breakfast", parentKey: "expense-food", name: "Breakfast", direction: CategoryDirectionExpense, sortOrder: 110},
	{key: "expense-food-lunch", parentKey: "expense-food", name: "Lunch", direction: CategoryDirectionExpense, sortOrder: 120},
	{key: "expense-food-dinner", parentKey: "expense-food", name: "Dinner", direction: CategoryDirectionExpense, sortOrder: 130},
	{key: "expense-food-coffee", parentKey: "expense-food", name: "Coffee & Drinks", direction: CategoryDirectionExpense, sortOrder: 140},
	{key: "expense-food-groceries", parentKey: "expense-food", name: "Groceries", direction: CategoryDirectionExpense, sortOrder: 150},
	{key: "expense-food-snacks", parentKey: "expense-food", name: "Snacks", direction: CategoryDirectionExpense, sortOrder: 160},
	{key: "expense-food-delivery", parentKey: "expense-food", name: "Delivery", direction: CategoryDirectionExpense, sortOrder: 170},

	{key: "expense-transport", name: "Transportation", direction: CategoryDirectionExpense, sortOrder: 200},
	{key: "expense-transport-transit", parentKey: "expense-transport", name: "Public Transit", direction: CategoryDirectionExpense, sortOrder: 210},
	{key: "expense-transport-taxi", parentKey: "expense-transport", name: "Taxi & Ride Share", direction: CategoryDirectionExpense, sortOrder: 220},
	{key: "expense-transport-fuel", parentKey: "expense-transport", name: "Fuel", direction: CategoryDirectionExpense, sortOrder: 230},
	{key: "expense-transport-parking", parentKey: "expense-transport", name: "Parking", direction: CategoryDirectionExpense, sortOrder: 240},
	{key: "expense-transport-maintenance", parentKey: "expense-transport", name: "Vehicle Maintenance", direction: CategoryDirectionExpense, sortOrder: 250},
	{key: "expense-transport-tolls", parentKey: "expense-transport", name: "Tolls", direction: CategoryDirectionExpense, sortOrder: 260},

	{key: "expense-shopping", name: "Shopping", direction: CategoryDirectionExpense, sortOrder: 300},
	{key: "expense-shopping-clothing", parentKey: "expense-shopping", name: "Clothing & Shoes", direction: CategoryDirectionExpense, sortOrder: 310},
	{key: "expense-shopping-home", parentKey: "expense-shopping", name: "Home Goods", direction: CategoryDirectionExpense, sortOrder: 320},
	{key: "expense-shopping-electronics", parentKey: "expense-shopping", name: "Electronics", direction: CategoryDirectionExpense, sortOrder: 330},
	{key: "expense-shopping-gifts", parentKey: "expense-shopping", name: "Gifts", direction: CategoryDirectionExpense, sortOrder: 340},
	{key: "expense-shopping-personal", parentKey: "expense-shopping", name: "Personal Care", direction: CategoryDirectionExpense, sortOrder: 350},
	{key: "expense-shopping-kids", parentKey: "expense-shopping", name: "Baby & Kids", direction: CategoryDirectionExpense, sortOrder: 360},

	{key: "expense-home", name: "Housing & Utilities", direction: CategoryDirectionExpense, sortOrder: 400},
	{key: "expense-home-rent", parentKey: "expense-home", name: "Rent or Mortgage", direction: CategoryDirectionExpense, sortOrder: 410},
	{key: "expense-home-utilities", parentKey: "expense-home", name: "Utilities", direction: CategoryDirectionExpense, sortOrder: 420},
	{key: "expense-home-internet", parentKey: "expense-home", name: "Internet", direction: CategoryDirectionExpense, sortOrder: 430},
	{key: "expense-home-phone", parentKey: "expense-home", name: "Phone", direction: CategoryDirectionExpense, sortOrder: 440},
	{key: "expense-home-repairs", parentKey: "expense-home", name: "Repairs", direction: CategoryDirectionExpense, sortOrder: 450},
	{key: "expense-home-property", parentKey: "expense-home", name: "Property Fees", direction: CategoryDirectionExpense, sortOrder: 460},

	{key: "expense-health", name: "Health", direction: CategoryDirectionExpense, sortOrder: 500},
	{key: "expense-health-medical", parentKey: "expense-health", name: "Medical", direction: CategoryDirectionExpense, sortOrder: 510},
	{key: "expense-health-pharmacy", parentKey: "expense-health", name: "Pharmacy", direction: CategoryDirectionExpense, sortOrder: 520},
	{key: "expense-health-fitness", parentKey: "expense-health", name: "Fitness", direction: CategoryDirectionExpense, sortOrder: 530},
	{key: "expense-health-insurance", parentKey: "expense-health", name: "Insurance", direction: CategoryDirectionExpense, sortOrder: 540},

	{key: "expense-life", name: "Life & Entertainment", direction: CategoryDirectionExpense, sortOrder: 600},
	{key: "expense-life-movies", parentKey: "expense-life", name: "Movies & Shows", direction: CategoryDirectionExpense, sortOrder: 610},
	{key: "expense-life-games", parentKey: "expense-life", name: "Games", direction: CategoryDirectionExpense, sortOrder: 620},
	{key: "expense-life-travel", parentKey: "expense-life", name: "Travel", direction: CategoryDirectionExpense, sortOrder: 630},
	{key: "expense-life-hobbies", parentKey: "expense-life", name: "Hobbies", direction: CategoryDirectionExpense, sortOrder: 640},
	{key: "expense-life-subscriptions", parentKey: "expense-life", name: "Subscriptions", direction: CategoryDirectionExpense, sortOrder: 650},

	{key: "expense-work", name: "Work & Study", direction: CategoryDirectionExpense, sortOrder: 700},
	{key: "expense-work-office", parentKey: "expense-work", name: "Office Supplies", direction: CategoryDirectionExpense, sortOrder: 710},
	{key: "expense-work-books", parentKey: "expense-work", name: "Books", direction: CategoryDirectionExpense, sortOrder: 720},
	{key: "expense-work-training", parentKey: "expense-work", name: "Training", direction: CategoryDirectionExpense, sortOrder: 730},
	{key: "expense-work-travel", parentKey: "expense-work", name: "Business Travel", direction: CategoryDirectionExpense, sortOrder: 740},

	{key: "expense-finance", name: "Finance & Giving", direction: CategoryDirectionExpense, sortOrder: 800},
	{key: "expense-finance-fees", parentKey: "expense-finance", name: "Bank Fees", direction: CategoryDirectionExpense, sortOrder: 810},
	{key: "expense-finance-interest", parentKey: "expense-finance", name: "Interest Paid", direction: CategoryDirectionExpense, sortOrder: 820},
	{key: "expense-finance-taxes", parentKey: "expense-finance", name: "Taxes", direction: CategoryDirectionExpense, sortOrder: 830},
	{key: "expense-finance-charity", parentKey: "expense-finance", name: "Charity", direction: CategoryDirectionExpense, sortOrder: 840},

	{key: "income-work", name: "Work Income", direction: CategoryDirectionIncome, sortOrder: 1000},
	{key: "income-work-salary", parentKey: "income-work", name: "Salary", direction: CategoryDirectionIncome, sortOrder: 1010},
	{key: "income-work-bonus", parentKey: "income-work", name: "Bonus", direction: CategoryDirectionIncome, sortOrder: 1020},
	{key: "income-work-freelance", parentKey: "income-work", name: "Freelance", direction: CategoryDirectionIncome, sortOrder: 1030},
	{key: "income-work-reimbursement", parentKey: "income-work", name: "Reimbursement", direction: CategoryDirectionIncome, sortOrder: 1040},
	{key: "income-work-benefits", parentKey: "income-work", name: "Benefits", direction: CategoryDirectionIncome, sortOrder: 1050},

	{key: "income-investment", name: "Investment Income", direction: CategoryDirectionIncome, sortOrder: 1100},
	{key: "income-investment-interest", parentKey: "income-investment", name: "Interest", direction: CategoryDirectionIncome, sortOrder: 1110},
	{key: "income-investment-dividends", parentKey: "income-investment", name: "Dividends", direction: CategoryDirectionIncome, sortOrder: 1120},
	{key: "income-investment-gains", parentKey: "income-investment", name: "Capital Gains", direction: CategoryDirectionIncome, sortOrder: 1130},

	{key: "income-other", name: "Other Income", direction: CategoryDirectionIncome, sortOrder: 1200},
	{key: "income-other-gifts", parentKey: "income-other", name: "Gifts Received", direction: CategoryDirectionIncome, sortOrder: 1210},
	{key: "income-other-refunds", parentKey: "income-other", name: "Refunds", direction: CategoryDirectionIncome, sortOrder: 1220},
	{key: "income-other-cashback", parentKey: "income-other", name: "Cashback", direction: CategoryDirectionIncome, sortOrder: 1230},
	{key: "income-other-misc", parentKey: "income-other", name: "Other Income", direction: CategoryDirectionIncome, sortOrder: 1240},

	// Additional standard-purpose categories used by Wacai imports.
	{key: "expense-food-drinks-fruit", parentKey: "expense-food", name: "Drinks & Fruit", direction: CategoryDirectionExpense, sortOrder: 2000},
	{key: "expense-food-late-night-meals", parentKey: "expense-food", name: "Late-night Meals", direction: CategoryDirectionExpense, sortOrder: 2010},
	{key: "expense-food-other-dining", parentKey: "expense-food", name: "Other Dining", direction: CategoryDirectionExpense, sortOrder: 2020},
	{key: "expense-transport-other-transportation", parentKey: "expense-transport", name: "Other Transportation", direction: CategoryDirectionExpense, sortOrder: 2030},
	{key: "expense-transport-rail-travel", parentKey: "expense-transport", name: "Rail Travel", direction: CategoryDirectionExpense, sortOrder: 2040},
	{key: "expense-transport-car-rental", parentKey: "expense-transport", name: "Car Rental", direction: CategoryDirectionExpense, sortOrder: 2050},
	{key: "expense-transport-air-travel", parentKey: "expense-transport", name: "Air Travel", direction: CategoryDirectionExpense, sortOrder: 2060},
	{key: "expense-transport-boat-ferry-travel", parentKey: "expense-transport", name: "Boat & Ferry Travel", direction: CategoryDirectionExpense, sortOrder: 2070},
	{key: "expense-transport-fines-compensation", parentKey: "expense-transport", name: "Fines & Compensation", direction: CategoryDirectionExpense, sortOrder: 2080},
	{key: "expense-transport-vehicle-purchases-loans", parentKey: "expense-transport", name: "Vehicle Purchases & Loans", direction: CategoryDirectionExpense, sortOrder: 2090},
	{key: "expense-transport-vehicle-insurance", parentKey: "expense-transport", name: "Vehicle Insurance", direction: CategoryDirectionExpense, sortOrder: 2100},
	{key: "expense-transport-driver-licensing", parentKey: "expense-transport", name: "Driver Licensing", direction: CategoryDirectionExpense, sortOrder: 2110},
	{key: "expense-finance-other-giving", parentKey: "expense-finance", name: "Other Giving", direction: CategoryDirectionExpense, sortOrder: 2120},
	{key: "expense-finance-payments-for-others", parentKey: "expense-finance", name: "Payments for Others", direction: CategoryDirectionExpense, sortOrder: 2130},
	{key: "expense-finance-family-support", parentKey: "expense-finance", name: "Family Support", direction: CategoryDirectionExpense, sortOrder: 2140},
	{key: "expense-finance-gifts-in-kind", parentKey: "expense-finance", name: "Gifts in Kind", direction: CategoryDirectionExpense, sortOrder: 2150},
	{key: "expense-finance-social-meals", parentKey: "expense-finance", name: "Social Meals", direction: CategoryDirectionExpense, sortOrder: 2160},
	{key: "expense-health-education", name: "Health & Education", direction: CategoryDirectionExpense, sortOrder: 2170},
	{key: "expense-health-education-other-health-education", parentKey: "expense-health-education", name: "Other Health & Education", direction: CategoryDirectionExpense, sortOrder: 2180},
	{key: "expense-health-personal-protective-equipment", parentKey: "expense-health", name: "Personal Protective Equipment", direction: CategoryDirectionExpense, sortOrder: 2190},
	{key: "expense-health-wellness", parentKey: "expense-health", name: "Wellness", direction: CategoryDirectionExpense, sortOrder: 2200},
	{key: "expense-work-hosting-domains", parentKey: "expense-work", name: "Hosting & Domains", direction: CategoryDirectionExpense, sortOrder: 2210},
	{key: "expense-work-school-supplies-textbooks", parentKey: "expense-work", name: "School Supplies & Textbooks", direction: CategoryDirectionExpense, sortOrder: 2220},
	{key: "expense-work-tuition", parentKey: "expense-work", name: "Tuition", direction: CategoryDirectionExpense, sortOrder: 2230},
	{key: "expense-work-early-childhood-education", parentKey: "expense-work", name: "Early Childhood Education", direction: CategoryDirectionExpense, sortOrder: 2240},
	{key: "expense-life-travel-accommodation", parentKey: "expense-life", name: "Travel Accommodation", direction: CategoryDirectionExpense, sortOrder: 2250},
	{key: "expense-life-lottery", parentKey: "expense-life", name: "Lottery", direction: CategoryDirectionExpense, sortOrder: 2260},
	{key: "expense-life-attractions", parentKey: "expense-life", name: "Attractions", direction: CategoryDirectionExpense, sortOrder: 2270},
	{key: "expense-life-tv-streaming", parentKey: "expense-life", name: "TV & Streaming", direction: CategoryDirectionExpense, sortOrder: 2280},
	{key: "expense-life-social-activities", parentKey: "expense-life", name: "Social Activities", direction: CategoryDirectionExpense, sortOrder: 2290},
	{key: "expense-life-other-entertainment", parentKey: "expense-life", name: "Other Entertainment", direction: CategoryDirectionExpense, sortOrder: 2300},
	{key: "expense-life-anime-comics", parentKey: "expense-life", name: "Anime & Comics", direction: CategoryDirectionExpense, sortOrder: 2310},
	{key: "expense-life-spa-bathing", parentKey: "expense-life", name: "Spa & Bathing", direction: CategoryDirectionExpense, sortOrder: 2320},
	{key: "expense-life-pets-gardening", parentKey: "expense-life", name: "Pets & Gardening", direction: CategoryDirectionExpense, sortOrder: 2330},
	{key: "expense-home-weddings-photography", parentKey: "expense-home", name: "Weddings & Photography", direction: CategoryDirectionExpense, sortOrder: 2340},
	{key: "expense-home-household-services", parentKey: "expense-home", name: "Household Services", direction: CategoryDirectionExpense, sortOrder: 2350},
	{key: "expense-home-postage-delivery", parentKey: "expense-home", name: "Postage & Delivery", direction: CategoryDirectionExpense, sortOrder: 2360},
	{key: "expense-home-building-materials", parentKey: "expense-home", name: "Building Materials", direction: CategoryDirectionExpense, sortOrder: 2370},
	{key: "expense-finance-expense-adjustments", parentKey: "expense-finance", name: "Expense Adjustments", direction: CategoryDirectionExpense, sortOrder: 2380},
	{key: "expense-home-other-household-expenses", parentKey: "expense-home", name: "Other Household Expenses", direction: CategoryDirectionExpense, sortOrder: 2390},
	{key: "expense-home-household-living-expenses", parentKey: "expense-home", name: "Household Living Expenses", direction: CategoryDirectionExpense, sortOrder: 2400},
	{key: "expense-finance-taxes-fees", parentKey: "expense-finance", name: "Taxes & Fees", direction: CategoryDirectionExpense, sortOrder: 2410},
	{key: "expense-home-household-insurance", parentKey: "expense-home", name: "Household Insurance", direction: CategoryDirectionExpense, sortOrder: 2420},
	{key: "expense-investment-expenses", name: "Investment Expenses", direction: CategoryDirectionExpense, sortOrder: 2430},
	{key: "expense-work-conferences", parentKey: "expense-work", name: "Conferences", direction: CategoryDirectionExpense, sortOrder: 2440},
	{key: "expense-investment-expenses-investment-insurance", parentKey: "expense-investment-expenses", name: "Investment Insurance", direction: CategoryDirectionExpense, sortOrder: 2450},
	{key: "expense-investment-expenses-investment-contributions", parentKey: "expense-investment-expenses", name: "Investment Contributions", direction: CategoryDirectionExpense, sortOrder: 2460},
	{key: "expense-investment-expenses-other-investment-expenses", parentKey: "expense-investment-expenses", name: "Other Investment Expenses", direction: CategoryDirectionExpense, sortOrder: 2470},
	{key: "expense-investment-expenses-investment-loans", parentKey: "expense-investment-expenses", name: "Investment Loans", direction: CategoryDirectionExpense, sortOrder: 2480},
	{key: "expense-investment-expenses-foreign-exchange", parentKey: "expense-investment-expenses", name: "Foreign Exchange", direction: CategoryDirectionExpense, sortOrder: 2490},
	{key: "expense-shopping-diy-supplies", parentKey: "expense-shopping", name: "DIY Supplies", direction: CategoryDirectionExpense, sortOrder: 2500},
	{key: "expense-shopping-sporting-goods", parentKey: "expense-shopping", name: "Sporting Goods", direction: CategoryDirectionExpense, sortOrder: 2510},
	{key: "expense-health-wellness-supplies", parentKey: "expense-health", name: "Wellness Supplies", direction: CategoryDirectionExpense, sortOrder: 2520},
	{key: "expense-shopping-photo-printing", parentKey: "expense-shopping", name: "Photo & Printing", direction: CategoryDirectionExpense, sortOrder: 2530},
	{key: "expense-shopping-stationery-toys", parentKey: "expense-shopping", name: "Stationery & Toys", direction: CategoryDirectionExpense, sortOrder: 2540},
	{key: "expense-shopping-software", parentKey: "expense-shopping", name: "Software", direction: CategoryDirectionExpense, sortOrder: 2550},
	{key: "expense-shopping-jewelry", parentKey: "expense-shopping", name: "Jewelry", direction: CategoryDirectionExpense, sortOrder: 2560},
	{key: "expense-shopping-other-shopping", parentKey: "expense-shopping", name: "Other Shopping", direction: CategoryDirectionExpense, sortOrder: 2570},
	{key: "expense-shopping-tobacco-alcohol", parentKey: "expense-shopping", name: "Tobacco & Alcohol", direction: CategoryDirectionExpense, sortOrder: 2580},
	{key: "expense-shopping-group-purchases", parentKey: "expense-shopping", name: "Group Purchases", direction: CategoryDirectionExpense, sortOrder: 2590},
	{key: "expense-finance-reimbursable-advances", parentKey: "expense-finance", name: "Reimbursable Advances", direction: CategoryDirectionExpense, sortOrder: 2600},
	{key: "expense-business-expenses", name: "Business Expenses", direction: CategoryDirectionExpense, sortOrder: 2610},
	{key: "expense-business-expenses-transportation", parentKey: "expense-business-expenses", name: "Transportation", direction: CategoryDirectionExpense, sortOrder: 2620},
	{key: "expense-business-expenses-meeting-event-expenses", parentKey: "expense-business-expenses", name: "Meeting & Event Expenses", direction: CategoryDirectionExpense, sortOrder: 2630},
	{key: "expense-business-expenses-office-expenses", parentKey: "expense-business-expenses", name: "Office Expenses", direction: CategoryDirectionExpense, sortOrder: 2640},
	{key: "expense-business-expenses-materials-supplies", parentKey: "expense-business-expenses", name: "Materials & Supplies", direction: CategoryDirectionExpense, sortOrder: 2650},
	{key: "expense-business-expenses-registration-fees", parentKey: "expense-business-expenses", name: "Registration Fees", direction: CategoryDirectionExpense, sortOrder: 2660},
	{key: "expense-business-expenses-operating-expenses", parentKey: "expense-business-expenses", name: "Operating Expenses", direction: CategoryDirectionExpense, sortOrder: 2670},
	{key: "income-work-commissions", parentKey: "income-work", name: "Commissions", direction: CategoryDirectionIncome, sortOrder: 2680},
	{key: "income-work-travel-allowance", parentKey: "income-work", name: "Travel Allowance", direction: CategoryDirectionIncome, sortOrder: 2690},
	{key: "income-investment-fund-income", parentKey: "income-investment", name: "Fund Income", direction: CategoryDirectionIncome, sortOrder: 2700},
	{key: "income-other-lottery-winnings", parentKey: "income-other", name: "Lottery Winnings", direction: CategoryDirectionIncome, sortOrder: 2710},
	{key: "income-other-income-adjustments", parentKey: "income-other", name: "Income Adjustments", direction: CategoryDirectionIncome, sortOrder: 2720},
	{key: "income-other-rental-income", parentKey: "income-other", name: "Rental Income", direction: CategoryDirectionIncome, sortOrder: 2730},
	{key: "income-other-sales-of-personal-items", parentKey: "income-other", name: "Sales of Personal Items", direction: CategoryDirectionIncome, sortOrder: 2740},
	{key: "income-investment-stock-income", parentKey: "income-investment", name: "Stock Income", direction: CategoryDirectionIncome, sortOrder: 2750},
	{key: "income-work-business-revenue", parentKey: "income-work", name: "Business Revenue", direction: CategoryDirectionIncome, sortOrder: 2760},
	{key: "income-work-sales-revenue", parentKey: "income-work", name: "Sales Revenue", direction: CategoryDirectionIncome, sortOrder: 2770},
	{key: "income-other-compensation", parentKey: "income-other", name: "Compensation", direction: CategoryDirectionIncome, sortOrder: 2780},
}

func defaultBookCategories(bookID string, now time.Time, idFor func(key string) string) []Category {
	ids := make(map[string]string, len(defaultCategorySpecs))
	for _, spec := range defaultCategorySpecs {
		ids[spec.key] = idFor(spec.key)
	}

	categories := make([]Category, 0, len(defaultCategorySpecs))
	for _, spec := range defaultCategorySpecs {
		categories = append(categories, Category{
			ID:        ids[spec.key],
			BookID:    bookID,
			ParentID:  ids[spec.parentKey],
			Name:      spec.name,
			Direction: spec.direction,
			SortOrder: spec.sortOrder,
			CreatedAt: now,
			UpdatedAt: now,
		})
	}

	return categories
}
