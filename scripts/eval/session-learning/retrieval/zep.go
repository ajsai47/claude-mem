// Run in a checkout of getzep/zep v0.27.2. Only the embedding client and
// pre-indexed fixture are supplied here. Ranking uses the upstream MemoryDAO.
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"github.com/getzep/zep/config"
	"github.com/getzep/zep/pkg/models"
	"github.com/getzep/zep/pkg/store/postgres"
	"github.com/pgvector/pgvector-go"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"
	"github.com/uptrace/bun/driver/pgdriver"
	"os"
)

type cache struct {
	models.ZepLLM
	vectors map[string][]float32
}

func (c cache) EmbedTexts(ctx context.Context, texts []string) ([][]float32, error) {
	return [][]float32{c.vectors[texts[0]]}, nil
}
func must(e error) {
	if e != nil {
		panic(e)
	}
}
func read[T any](path string) T {
	b, e := os.ReadFile(path)
	must(e)
	var result T
	must(json.Unmarshal(b, &result))
	return result
}
func main() {
	ctx := context.Background()
	db := bun.NewDB(sql.OpenDB(pgdriver.NewConnector(pgdriver.WithNetwork("unix"), pgdriver.WithAddr(os.Getenv("PGHOST")+"/.s.PGSQL.5432"), pgdriver.WithInsecure(true), pgdriver.WithUser("bench"), pgdriver.WithDatabase("postgres"))), pgdialect.New())
	defer db.Close()
	db.SetMaxOpenConns(1)
	_, err := db.Exec("CREATE EXTENSION IF NOT EXISTS vector; CREATE TEMP TABLE message(uuid uuid default gen_random_uuid(),created_at timestamptz default now(),role text default 'user',content text,metadata jsonb,token_count integer default 0,session_id text default 'pool',deleted_at timestamptz); CREATE TEMP TABLE message_embedding(message_uuid uuid,embedding vector(384))")
	must(err)
	docs := read[map[string]string]("documents.json")
	vectors := read[map[string][]float32]("documents.vec.json")
	for id, body := range docs {
		_, e := db.Exec("WITH m AS (INSERT INTO message(content,metadata) VALUES (?,jsonb_build_object('id',?::text)) RETURNING uuid) INSERT INTO message_embedding SELECT uuid,?::vector FROM m", body, id, pgvector.NewVector(vectors[id]))
		must(e)
	}
	qv := read[map[string][]float32]("questions.vec.json")
	queries := read[map[string]string]("questions.json")
	byText := map[string][]float32{}
	for id, text := range queries {
		byText[text] = qv[id]
	}
	state := &models.AppState{Config: &config.Config{}, LLMClient: cache{vectors: byText}}
	dao, e := postgres.NewMemoryDAO(db, state, "pool")
	must(e)
	output := map[string][]string{}
	for id, text := range queries {
		hits, e := dao.Search(ctx, &models.MemorySearchPayload{Text: text, SearchType: models.SearchTypeSimilarity, SearchScope: models.SearchScopeMessages}, 10)
		must(e)
		for _, hit := range hits {
			output[id] = append(output[id], hit.Message.Metadata["id"].(string))
		}
	}
	out, err := json.Marshal(output)
	must(err)
	must(os.WriteFile("zep.json", out, 0600))
}
