import { describe, expect, it } from "vitest";
import { type ErSchema, schemaCode } from "../src/index.js";

/** A user writes posts: Post.authorId references User.id (many posts to one user). */
const blog: ErSchema = {
  tables: [
    {
      name: "User",
      columns: [
        { name: "id", type: "uuid", pk: true },
        { name: "email", type: "text", unique: true },
        { name: "name", type: "text", nullable: true },
      ],
    },
    {
      name: "Post",
      description: "A blog post.",
      columns: [
        { name: "id", type: "uuid", pk: true },
        { name: "authorId", type: "uuid", fk: true },
        { name: "title", type: "varchar(200)" },
        { name: "published", type: "boolean" },
      ],
    },
  ],
  relations: [
    {
      from: { table: "Post", column: "authorId" },
      to: { table: "User", column: "id" },
      fromHead: "many",
      toHead: "one",
    },
  ],
};

describe("schemaCode", () => {
  it("writes a Prisma schema with both sides of the relation", () => {
    const code = schemaCode(blog, "prisma");
    expect(code).toContain("model User {");
    expect(code).toContain("/// A blog post.\nmodel Post {");
    expect(code).toMatch(/\n {2}id\s+String\s+@id @db\.Uuid\n/);
    expect(code).toMatch(/\n {2}email\s+String\s+@unique\n/);
    expect(code).toMatch(/\n {2}name\s+String\?\n/);
    expect(code).toMatch(/\n {2}title\s+String\s+@db\.VarChar\(200\)\n/);
    expect(code).toMatch(
      /\n {2}author\s+User\s+@relation\(fields: \[authorId\], references: \[id\]\)\n/,
    );
    expect(code).toMatch(/\n {2}posts\s+Post\[\]\n/);
  });

  it("writes Postgres DDL with keys and the foreign key", () => {
    const code = schemaCode(blog, "sql");
    expect(code).toContain('CREATE TABLE "User" (');
    expect(code).toContain('  "id" uuid NOT NULL,');
    expect(code).toContain('  "name" text,');
    expect(code).toContain('  "title" varchar(200) NOT NULL,');
    expect(code).toContain('CONSTRAINT "User_pkey" PRIMARY KEY ("id")');
    expect(code).toContain('CONSTRAINT "User_email_key" UNIQUE ("email")');
    expect(code).toContain(
      'ALTER TABLE "Post" ADD CONSTRAINT "Post_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User" ("id");',
    );
  });

  it("writes a Drizzle schema that references the other table", () => {
    const code = schemaCode(blog, "drizzle");
    expect(code).toContain("import {");
    expect(code).toContain('pgTable("User"');
    expect(code).toContain('  id: uuid("id").primaryKey(),');
    expect(code).toContain('  email: text("email").notNull().unique(),');
    expect(code).toContain('  authorId: uuid("authorId").notNull().references(() => user.id),');
    expect(code).toContain('  title: varchar("title", { length: 200 }).notNull(),');
  });

  it("notes a relation drawn without columns instead of inventing keys", () => {
    const loose: ErSchema = {
      ...blog,
      relations: [
        {
          from: { table: "Post", column: null },
          to: { table: "User", column: null },
          fromHead: "many",
          toHead: "one",
        },
      ],
    };
    expect(schemaCode(loose, "prisma")).toContain(
      "// Post → User: draw both ends at a column to make it a relation.",
    );
    expect(schemaCode(loose, "sql")).not.toContain("FOREIGN KEY");
  });

  it("keeps names that aren't identifiers usable", () => {
    const odd: ErSchema = {
      tables: [{ name: "order items", columns: [{ name: "line no", type: "int", pk: true }] }],
      relations: [],
    };
    const code = schemaCode(odd, "prisma");
    expect(code).toContain("model order_items {");
    expect(code).toMatch(/line_no\s+Int\s+@id @map\("line no"\)/);
    expect(code).toContain('@@map("order items")');
  });
});
