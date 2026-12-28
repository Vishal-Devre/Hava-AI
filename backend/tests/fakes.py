from copy import deepcopy
from uuid import uuid4


class FakeStorageBucket:
    def __init__(self, database):
        self.database = database

    def upload(self, path, data, file_options=None):
        self.database.storage_objects[path] = data
        return {"path": path}

    def remove(self, paths):
        for path in paths:
            self.database.storage_objects.pop(path, None)
        return [{"name": path} for path in paths]


class FakeStorage:
    def __init__(self, database):
        self.database = database

    def from_(self, _bucket):
        return FakeStorageBucket(self.database)


class FakeQuery:
    def __init__(self, database, table):
        self.database = database
        self.table_name = table
        self.operation = "select"
        self.payload = None
        self.filters = []
        self.sort = None
        self.limit_value = None

    def select(self, _columns):
        return self

    def eq(self, column, value):
        self.filters.append(("eq", column, value))
        return self

    def in_(self, column, values):
        self.filters.append(("in", column, values))
        return self

    def limit(self, value):
        self.limit_value = value
        return self

    def order(self, column, desc=False):
        self.sort = (column, desc)
        return self

    def insert(self, payload):
        self.operation = "insert"
        self.payload = payload
        return self

    def update(self, payload):
        self.operation = "update"
        self.payload = payload
        return self

    def delete(self):
        self.operation = "delete"
        return self

    def execute(self):
        if self.database.fail_operation == (self.table_name, self.operation):
            raise RuntimeError("simulated database failure")
        rows = self.database.tables.setdefault(self.table_name, [])
        def matches(row):
            for operation, column, value in self.filters:
                if operation == "eq" and row.get(column) != value:
                    return False
                if operation == "in" and row.get(column) not in value:
                    return False
            return True

        selected = [row for row in rows if matches(row)]

        if self.operation == "insert":
            new_rows = deepcopy(self.payload if isinstance(self.payload, list) else [self.payload])
            for new_row in new_rows:
                if self.table_name == "documents" and any(
                    row.get("user_id") == new_row.get("user_id")
                    and row.get("content_hash") == new_row.get("content_hash")
                    for row in rows
                ):
                    raise RuntimeError("duplicate document")
                if self.table_name == "conversations":
                    new_row.setdefault("id", str(uuid4()))
                    new_row.setdefault("created_at", "2026-01-01T00:00:00Z")
                elif self.table_name == "messages":
                    new_row.setdefault(
                        "id",
                        max((row.get("id", 0) for row in rows), default=0) + 1,
                    )
                    new_row.setdefault("created_at", "2026-01-01T00:00:00Z")
                rows.append(deepcopy(new_row))
            return type("Response", (), {"data": deepcopy(new_rows)})()

        if self.operation == "update":
            for row in selected:
                row.update(self.payload)
            return type("Response", (), {"data": deepcopy(selected)})()

        if self.operation == "delete":
            self.database.tables[self.table_name] = [
                row for row in rows if row not in selected
            ]
            if self.table_name == "documents":
                deleted_ids = {row["id"] for row in selected}
                self.database.tables["document_chunks"] = [
                    row for row in self.database.tables.get("document_chunks", [])
                    if row.get("document_id") not in deleted_ids
                ]
            return type("Response", (), {"data": deepcopy(selected)})()

        if self.sort:
            column, desc = self.sort
            selected.sort(
                key=lambda row: row.get(column) if row.get(column) is not None else "",
                reverse=desc,
            )
        if self.limit_value is not None:
            selected = selected[: self.limit_value]
        return type("Response", (), {"data": deepcopy(selected)})()


class FakeTable:
    def __init__(self, database, table):
        self.database = database
        self.table = table

    def __getattr__(self, name):
        return getattr(FakeQuery(self.database, self.table), name)


class FakeDatabase:
    def __init__(self):
        self.tables = {"documents": [], "document_chunks": []}
        self.storage_objects = {}
        self.fail_operation = None
        self.storage = FakeStorage(self)

    def table(self, name):
        return FakeTable(self, name)
