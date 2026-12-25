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
The Role of a manager, responsible for items and Workers. An Admin may do everything a Storekeeper may.
_Avoid_: Manager, superuser, server administrator (a person with console access, who need not be a Worker)

**Storekeeper**:
The Role of a Worker who records goods coming in and being written off.
_Avoid_: Clerk, operator

**Deactivated**:
The state of a Worker who may no longer log in but whose account is kept. It ends all their Sessions and can be reversed.
_Avoid_: Deleted, blocked, disabled

**Session**:
A Worker's period of access that starts at login and lasts at most seven days. Logout, a password reset or deactivation ends it sooner. A Worker may have several at once.
_Avoid_: Login, token
