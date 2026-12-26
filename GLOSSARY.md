# Inventory

Tracks stock quantities in a warehouse and controls who may work with them.

## Language

**Worker**:
A person who works at the warehouse and has their own account. Accounts are never shared between people.
_Avoid_: User, employee, account

**Role**:
What a Worker is allowed to do. Every Worker has exactly one: Admin or Storekeeper.
_Avoid_: Permission, group

**Admin**:
The Role of a manager, responsible for Items and Workers. An Admin may do everything a Storekeeper may.
_Avoid_: Manager, superuser, server administrator (a person with console access, who need not be a Worker)

**Storekeeper**:
The Role of a Worker who records Receipts and Write-offs.
_Avoid_: Clerk, operator

**Deactivated**:
The state of a Worker who may no longer log in but whose account is kept. It ends all their Sessions and can be reversed.
_Avoid_: Deleted, blocked, disabled

**Session**:
A Worker's period of access that starts at login and lasts at most seven days. Logout, a password reset or deactivation ends it sooner. A Worker may have several at once.
_Avoid_: Login, token

**Item**:
A kind of goods kept in the warehouse, not a single physical piece.
_Avoid_: Product, article, goods

**SKU**:
The code people use to identify an Item. No two Items share one, and letter case does not matter.
_Avoid_: Article number, item code, barcode

**Unit**:
What an Item's quantity is measured in, such as pieces or kilograms. Every Item has exactly one.
_Avoid_: Measure, UOM

**Movement**:
A recorded change in the quantity of one Item, made by one Worker. It is either a Receipt or a Write-off and is never altered or removed; a mistake is corrected by an opposite Movement.
_Avoid_: Transaction, operation, stock change

**Receipt**:
A Movement that brings a quantity of an Item into the warehouse.
_Avoid_: Delivery, purchase, income

**Write-off**:
A Movement that takes a quantity of an Item out of the warehouse for any reason, including sale and use, not only loss or damage.
_Avoid_: Issue, shipment, expense

**Stock**:
The quantity of an Item in the warehouse now: all its Receipts minus all its Write-offs. It is never negative.
_Avoid_: Balance, inventory, remainder

**Minimum Stock**:
The quantity set for an Item below which its Stock means the Item needs reordering. Zero means it never does.
_Avoid_: Reorder point, threshold, safety stock
