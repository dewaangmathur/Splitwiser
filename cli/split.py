import math
import re
from collections import defaultdict
from datetime import date


# ─────────────────────────────────────────────
#  Guardian parsing
# ─────────────────────────────────────────────

def parse_members_input(raw):
    """
    Parse member names with optional guardian syntax.

    Syntax:
        aman{saloni}        -> aman's balance goes entirely to saloni
        aman{saloni,ram}    -> aman's balance split equally between saloni & ram

    Edge-case: if any guardian name is not in the final members list,
    the {} is silently ignored and the person is treated as a normal member.

    Returns:
        members          : list of clean member names
        raw_guardian_map : dict { member: [guardian1, ...] }  (pre-validation)
    """
    members = []
    raw_guardian_map = {}

    # Commas separate names, so a name can have spaces. {guardians} can follow it.
    for text, inner in re.findall(r"([^,{}\n]+)(?:\{([^{}]*)\})?", raw):
        name = " ".join(text.split())
        if not name:
            continue
        if name in members:
            print(f"  ⚠️  '{name}' was entered more than once — only the first entry is used.")
            continue
        members.append(name)
        guardians = list(dict.fromkeys(split_names(inner)))
        if guardians:
            raw_guardian_map[name] = guardians

    return members, raw_guardian_map


def split_names(raw):
    return [n for n in (" ".join(part.split()) for part in raw.split(",")) if n]


def validate_guardians(members, raw_guardian_map):
    """
    Validate that every guardian name actually exists in members.
    If ANY guardian in the list is invalid, drop the entire {} for that person.

    Returns:
        guardian_map : dict { member: [valid_guardian1, ...] }
        warnings     : list of warning strings to display
    """
    member_set = set(members)
    guardian_map = {}
    warnings = []

    for person, guardians in raw_guardian_map.items():
        invalid = [g for g in guardians if g not in member_set]

        if invalid:
            warnings.append(
                f"  ⚠️  Guardian name(s) {invalid} for '{person}' not found in members "
                f"— treating '{person}' as a normal member (guardian rule ignored)."
            )
        else:
            guardian_map[person] = guardians

    # Nobody can end up as their own guardian, directly (a{a}) or in a loop (a{b} b{a}).
    def guards_self(person):
        seen, stack = set(), list(guardian_map[person])
        while stack:
            g = stack.pop()
            if g == person:
                return True
            if g not in seen:
                seen.add(g)
                stack.extend(guardian_map.get(g, []))
        return False

    for person in [p for p in guardian_map if guards_self(p)]:
        warnings.append(
            f"  ⚠️  '{person}' would end up as their own guardian "
            f"— treating '{person}' as a normal member."
        )
        del guardian_map[person]

    return guardian_map, warnings


# ─────────────────────────────────────────────
#  Core settlement logic
# ─────────────────────────────────────────────

def to_paise(rupees):
    return math.floor(rupees * 100 + 0.5)


def round_to_zero_sum(balance):
    """Round to whole paise, giving leftover paise to whoever lost most by rounding."""
    rounded = {p: math.floor(v + 0.5) for p, v in balance.items()}
    leftover = -sum(rounded.values())
    step = 1 if leftover > 0 else -1
    by_loss = sorted(balance, key=lambda p: -step * (balance[p] - rounded[p]))
    for p in by_loss[:abs(leftover)]:
        rounded[p] += step
    return rounded


def settle(balance):
    """Greedy settlement of paise balances: biggest debtor pays biggest creditor."""
    debtors   = sorted([[p, -b] for p, b in balance.items() if b < 0], key=lambda x: -x[1])
    creditors = sorted([[p,  b] for p, b in balance.items() if b > 0], key=lambda x: -x[1])

    i, j = 0, 0
    transactions = []
    while i < len(debtors) and j < len(creditors):
        amount = min(debtors[i][1], creditors[j][1])
        transactions.append((debtors[i][0], amount / 100, creditors[j][0]))
        debtors[i][1]   -= amount
        creditors[j][1] -= amount
        if debtors[i][1]   == 0: i += 1
        if creditors[j][1] == 0: j += 1
    return transactions


def minimize_transactions(expenses, custom_debts=None, already_paid=None):
    """Returns (transactions in ₹, balance in whole paise that sum to zero)."""
    balance = defaultdict(float)

    # Equal split expenses (a payer need not be a participant)
    for exp in expenses:
        total = sum(to_paise(amt) for amt in exp["payers"].values())
        for payer, amt in exp["payers"].items():
            balance[payer] += to_paise(amt)
        for person in exp["participants"]:
            balance[person] -= total / len(exp["participants"])

    # Custom debts
    for debt in custom_debts or []:
        balance[debt["from"]] -= to_paise(debt["amount"])
        balance[debt["to"]]   += to_paise(debt["amount"])

    # Already paid
    for ap in already_paid or []:
        balance[ap["from"]] += to_paise(ap["amount"])
        balance[ap["to"]]   -= to_paise(ap["amount"])

    balance = round_to_zero_sum(balance)
    return settle(balance), balance


def aggregate_with_guardians(balance, guardian_map):
    """
    Transfer guarded members' balances to their guardians, then re-settle.

    Both debts (negative balance) and credits (positive balance) transfer.
    Split equally among multiple guardians; leftover paise go to the first ones.

    Returns:
        agg_transactions : list of (debtor, amount, creditor)
        notes            : list of human-readable note strings
        agg_balance      : modified balance dict (paise)
    """
    notes = []
    agg_balance = dict(balance)

    # Handle a guardian who is themselves guarded only after everyone they cover.
    todo = list(guardian_map)
    while todo:
        person = next(p for p in todo if not any(p in guardian_map[q] for q in todo))
        todo.remove(person)
        guardians = guardian_map[person]
        person_bal = agg_balance.get(person, 0)
        if person_bal == 0:
            notes.append(f"  ✅ {person} was already settled — no transfer needed.")
            continue

        sign = 1 if person_bal > 0 else -1
        each, extra = divmod(abs(person_bal), len(guardians))
        for idx, guardian in enumerate(guardians):
            portion = each + (1 if idx < extra else 0)
            if portion == 0:
                continue
            agg_balance[guardian] = agg_balance.get(guardian, 0) + sign * portion
            if sign > 0:
                # person had a credit → guardian now receives it
                notes.append(f"  💚 {guardian} receives ₹{portion / 100:.2f} on behalf of {person}")
            else:
                # person had a debt → guardian now pays it
                notes.append(f"  💸 {guardian} pays ₹{portion / 100:.2f} on behalf of {person}")

        agg_balance[person] = 0  # person cleared out

    return settle(agg_balance), notes, agg_balance


# ─────────────────────────────────────────────
#  Input helpers
# ─────────────────────────────────────────────

def input_date(prompt, default=None):
    default_str = default or date.today().strftime("%d/%m/%Y")
    val = input(f"  {prompt} [default: {default_str}]: ").strip()
    return val if val else default_str


def input_count(prompt, minimum=0):
    while True:
        try:
            n = int(input(prompt))
            if n >= minimum:
                return n
        except ValueError:
            pass
        print(f"  ⚠️  Enter a whole number, {minimum} or more.")


def input_amount(prompt):
    while True:
        try:
            amount = float(input(prompt))
            if math.isfinite(amount) and amount >= 0:
                return amount
        except ValueError:
            pass
        print("  ⚠️  Enter an amount, 0 or more.")


def input_member(prompt, members):
    while True:
        name = input(prompt).strip()
        if name in members:
            return name
        print(f"  ⚠️  '{name}' is not a member. Members: {', '.join(members)}")


def input_participants(prompt, members):
    while True:
        names = list(dict.fromkeys(split_names(input(prompt))))
        unknown = [n for n in names if n not in members]
        if names and not unknown:
            return names
        print(f"  ⚠️  Enter at least one member. Not recognised: {', '.join(unknown) or 'nothing entered'}")


def get_already_paid(members):
    already_paid = []
    add = input("\nDo you want to add already-paid entries? (y/n): ").strip().lower()
    if add != 'y':
        return already_paid

    print("(From = who already paid | To = who received the payment)")
    n = input_count("How many already-paid entries? ")
    for i in range(n):
        print(f"\n✅ Already Paid #{i+1}")
        from_person = input_member("  From (already paid): ", members)
        to_person   = input_member("  To   (received):     ", members)
        amount      = input_amount("  Amount (₹): ")
        description = input("  Description (optional): ").strip()
        entry_date  = input_date("Date (DD/MM/YYYY)")

        if from_person != to_person and amount > 0:
            already_paid.append({
                "from":        from_person,
                "to":          to_person,
                "amount":      amount,
                "description": description if description else "Already paid",
                "date":        entry_date,
            })
        else:
            print("  ⚠️  Skipped: same person or zero amount.")

    return already_paid


# ─────────────────────────────────────────────
#  Main
# ─────────────────────────────────────────────

def main():
    print("💰 Splitwiserrr - Smart Group Expense Splitter")
    print("=" * 60)

    print("Enter names with commas between them, like Clark Kent, Bruce Wayne.")
    print("  Guardian syntax: aman{saloni}      → aman covered by saloni")
    print("                   aman{saloni,ram}  → aman covered equally by saloni & ram")
    print("  Edge case: if a guardian name doesn't exist it's ignored.")
    members = []
    while not members:
        members, raw_guardian_map = parse_members_input(input("Names: "))
    guardian_map, warnings    = validate_guardians(members, raw_guardian_map)

    if warnings:
        print()
        for w in warnings:
            print(w)

    if guardian_map:
        print("\n🔗 Guardian assignments confirmed:")
        for person, guardians in guardian_map.items():
            print(f"   {person}  →  covered by {', '.join(guardians)}")

    trip_date = input_date("\nTrip / Group Date (DD/MM/YYYY)")

    # ── Equal split expense groups ────────────────────────────────
    g = input_count("\nEnter number of expense groups (equal splits): ")
    expenses = []

    for i in range(g):
        print(f"\n🧾 Expense Group #{i+1}")
        participants = input_participants("  Who participated? (commas between names): ", members)

        num_payers = input_count("  How many payments were made in this group? ", 1)
        payers     = defaultdict(float)
        payments   = []

        for _ in range(num_payers):
            payer_name  = input_member("  Enter payer name: ", members)
            amount_paid = input_amount(f"  Amount paid by {payer_name} (₹): ")
            description = input(f"  Description for {payer_name}'s payment: ").strip() or "No description"
            entry_date  = input_date("Date for this payment (DD/MM/YYYY)")
            payers[payer_name] += to_paise(amount_paid) / 100  # one person may pay more than once
            payments.append((payer_name, amount_paid, description, entry_date))

        expenses.append({
            "payers":      payers,
            "payments":    payments,
            "participants": participants,
        })

    # ── Custom debts ──────────────────────────────────────────────
    print("\n" + "=" * 60)
    custom_debts = []
    add_custom = input("\nDo you want to add global custom debts (unequal dues)? (y/n): ").strip().lower()

    if add_custom == 'y':
        print("(From = person who owes | To = person who receives)")
        num_debts = input_count("How many custom debts to add? ")

        for i in range(num_debts):
            print(f"\n💸 Custom Debt #{i+1}")
            from_person = input_member("  From (who owes):     ", members)
            to_person   = input_member("  To   (who receives): ", members)
            amount      = input_amount("  Amount (₹): ")
            description = input("  Description (optional): ").strip()
            entry_date  = input_date("Date (DD/MM/YYYY)")

            if from_person != to_person and amount > 0:
                custom_debts.append({
                    "from":        from_person,
                    "to":          to_person,
                    "amount":      amount,
                    "description": description if description else "No description",
                    "date":        entry_date,
                })
            else:
                print("  ⚠️  Skipped: same person or zero amount.")

    # ── Already paid ──────────────────────────────────────────────
    already_paid = get_already_paid(members)

    # ── Display summary ───────────────────────────────────────────
    print("\n" + "=" * 60)
    print("📊 EXPENSE SUMMARY")
    print("=" * 60)
    print(f"📅 Trip / Group Date: {trip_date}")

    for idx, exp in enumerate(expenses):
        print(f"\n💡 Group #{idx+1}")
        for payer, amt, desc, dt in exp["payments"]:
            date_str = f" ({dt})" if dt else ""
            print(f"   {payer} paid ₹{amt:.2f} → {desc}{date_str}")
        print(f"   Participants: {', '.join(exp['participants'])}")

    if already_paid:
        print("\n✅ Already Paid:")
        for ap in already_paid:
            date_str = f" ({ap['date']})" if ap.get('date') else ""
            print(f"   {ap['from']} → {ap['to']}: ₹{ap['amount']:.2f} ({ap['description']}){date_str}")

    if custom_debts:
        print("\n💸 Custom Debts:")
        for debt in custom_debts:
            date_str = f" ({debt['date']})" if debt.get('date') else ""
            print(f"   {debt['from']} owes {debt['to']} ₹{debt['amount']:.2f} → {debt['description']}{date_str}")

    # ── Compute base settlements ──────────────────────────────────
    transactions, balance = minimize_transactions(expenses, custom_debts, already_paid)

    print("\n" + "=" * 60)
    print("⚖  FINAL BALANCES")
    print("=" * 60)
    for p in members:
        amt = balance.get(p, 0) / 100
        if   amt > 0:  print(f"  {p}: gets ₹{amt:.2f}")
        elif amt < 0:  print(f"  {p}: owes ₹{-amt:.2f}")
        else:          print(f"  {p}: settled up ✅")

    print("\n" + "=" * 60)
    print("💳 SIMPLIFIED TRANSACTIONS")
    print("=" * 60)
    if transactions:
        for debtor, amt, creditor in transactions:
            print(f"   {debtor} pays ₹{amt:.2f} to {creditor}")
    else:
        print("  All settled up! 🎉")

    # ── Guardian aggregation (only if any guardians set) ─────────
    if guardian_map:
        agg_transactions, notes, _ = aggregate_with_guardians(balance, guardian_map)

        print("\n" + "=" * 60)
        print("🔗 AGGREGATED TRANSACTIONS (After Guardian Transfer)")
        print("=" * 60)

        print("\n📋 Transfer Notes:")
        if notes:
            for note in notes:
                print(note)
        else:
            print("  (no transfers needed)")

        print("\n💳 Aggregated Simplified Transactions:")
        if agg_transactions:
            for debtor, amt, creditor in agg_transactions:
                print(f"   {debtor} pays ₹{amt:.2f} to {creditor}")
        else:
            print("  All settled up! 🎉")

    print("\n✅ Calculation Complete!")


if __name__ == "__main__":
    main()