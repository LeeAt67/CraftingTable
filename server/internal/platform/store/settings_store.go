package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/leeat/craftingtable/server/internal/settings"
)

const selectSettings = `
SELECT
  week_start,
  time_format,
  default_category_id,
  version
FROM settings
WHERE id = 1`

func (s *SQLiteStore) GetSettings(ctx context.Context) (settings.Settings, error) {
	return scanSettings(s.db.QueryRowContext(ctx, selectSettings))
}

func (s *SQLiteStore) UpdateSettings(
	ctx context.Context,
	input settings.UpdateSettingsInput,
) (settings.Settings, error) {
	transaction, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return settings.Settings{}, fmt.Errorf("begin update settings: %w", err)
	}
	defer func() { _ = transaction.Rollback() }()

	current, err := scanSettings(transaction.QueryRowContext(ctx, selectSettings))
	if err != nil {
		return settings.Settings{}, err
	}
	weekStart := current.WeekStart
	if input.WeekStart != nil {
		weekStart = *input.WeekStart
	}
	timeFormat := current.TimeFormat
	if input.TimeFormat != nil {
		timeFormat = *input.TimeFormat
	}
	defaultCategoryID := current.DefaultCategoryID
	hasDefaultCategoryChange := input.DefaultCategoryID != nil &&
		input.DefaultCategoryID.Set
	if hasDefaultCategoryChange {
		defaultCategoryID = input.DefaultCategoryID.Value
		if defaultCategoryID != nil {
			if err := ensureCategoryExists(ctx, transaction, *defaultCategoryID); err != nil {
				return settings.Settings{}, err
			}
		}
	}
	if !hasDefaultCategoryChange && defaultCategoryID != nil {
		var exists int
		err := transaction.QueryRowContext(
			ctx,
			`SELECT 1 FROM categories WHERE id = ?`,
			*defaultCategoryID,
		).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			defaultCategoryID = nil
		} else if err != nil {
			return settings.Settings{}, fmt.Errorf("check stored settings category: %w", err)
		}
	}

	version := current.Version
	if input.WeekStart != nil ||
		input.TimeFormat != nil ||
		hasDefaultCategoryChange {
		version++
	}
	_, err = transaction.ExecContext(
		ctx,
		`UPDATE settings
		 SET week_start = ?, time_format = ?, default_category_id = ?,
		     version = ?, updated_at = ?
		 WHERE id = 1`,
		string(weekStart),
		string(timeFormat),
		nullableValue(defaultCategoryID),
		version,
		time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
	)
	if err != nil {
		return settings.Settings{}, fmt.Errorf("update settings: %w", err)
	}
	if err := transaction.Commit(); err != nil {
		return settings.Settings{}, fmt.Errorf("commit update settings: %w", err)
	}
	return settings.Settings{
		WeekStart:         weekStart,
		TimeFormat:        timeFormat,
		DefaultCategoryID: defaultCategoryID,
		Version:           version,
	}, nil
}

func ensureCategoryExists(
	ctx context.Context,
	transaction *sql.Tx,
	categoryID string,
) error {
	var exists int
	err := transaction.QueryRowContext(
		ctx,
		`SELECT 1 FROM categories WHERE id = ?`,
		categoryID,
	).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return settings.ErrCategoryNotFound
	}
	if err != nil {
		return fmt.Errorf("check settings category: %w", err)
	}
	return nil
}

type settingsScanner interface {
	Scan(dest ...any) error
}

func scanSettings(scanner settingsScanner) (settings.Settings, error) {
	var (
		value             settings.Settings
		weekStart         string
		timeFormat        string
		defaultCategoryID sql.NullString
	)
	if err := scanner.Scan(
		&weekStart,
		&timeFormat,
		&defaultCategoryID,
		&value.Version,
	); err != nil {
		return settings.Settings{}, fmt.Errorf("scan settings: %w", err)
	}
	value.WeekStart = settings.WeekStart(weekStart)
	value.TimeFormat = settings.TimeFormat(timeFormat)
	if defaultCategoryID.Valid {
		id := defaultCategoryID.String
		value.DefaultCategoryID = &id
	}
	return value, nil
}
