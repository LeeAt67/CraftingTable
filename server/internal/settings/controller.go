package settings

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/leeat/craftingtable/server/internal/platform/httpapi"
)

type Controller struct {
	repository Repository
	logger     *slog.Logger
}

func NewController(repository Repository, logger *slog.Logger) *Controller {
	return &Controller{repository: repository, logger: logger}
}

func (c *Controller) Register(router *httpapi.Router) {
	router.Handle("GET /api/v1/settings", c.getSettings)
	router.Handle("POST /api/v1/settings/update", c.updateSettings)
}

type updateSettingsRequest struct {
	WeekStart         *WeekStart     `json:"weekStart"`
	TimeFormat        *TimeFormat    `json:"timeFormat"`
	DefaultCategoryID OptionalString `json:"defaultCategoryId"`
}

func (c *Controller) getSettings(w http.ResponseWriter, r *http.Request) {
	current, err := c.repository.GetSettings(r.Context())
	if err != nil {
		c.internalError(w, r, "加载设置失败", err)
		return
	}
	httpapi.OK(w, http.StatusOK, current)
}

func (c *Controller) updateSettings(w http.ResponseWriter, r *http.Request) {
	var request updateSettingsRequest
	if err := httpapi.ReadJSON(w, r, &request); err != nil {
		writeValidationError(w, r, "参数错误")
		return
	}
	if request.WeekStart != nil && !ValidateWeekStart(*request.WeekStart) {
		writeValidationError(w, r, "每周起始日必须是 monday 或 sunday")
		return
	}
	if request.TimeFormat != nil && !ValidateTimeFormat(*request.TimeFormat) {
		writeValidationError(w, r, "时间格式必须是 12h 或 24h")
		return
	}
	var defaultCategoryID *OptionalString
	if request.DefaultCategoryID.Set {
		normalized, message := NormalizeCategoryID(request.DefaultCategoryID.Value)
		if message != "" {
			writeValidationError(w, r, message)
			return
		}
		defaultCategoryID = SetDefaultCategoryID(normalized)
	}

	updated, err := c.repository.UpdateSettings(r.Context(), UpdateSettingsInput{
		WeekStart:         request.WeekStart,
		TimeFormat:        request.TimeFormat,
		DefaultCategoryID: defaultCategoryID,
	})
	if err != nil {
		var validation ValidationError
		switch {
		case errors.As(err, &validation):
			writeValidationError(w, r, validation.Message)
		case errors.Is(err, ErrCategoryNotFound):
			writeValidationError(w, r, "默认分类不存在")
		default:
			c.internalError(w, r, "保存设置失败", err)
		}
		return
	}
	httpapi.OK(w, http.StatusOK, updated)
}

func (c *Controller) internalError(
	w http.ResponseWriter,
	r *http.Request,
	message string,
	err error,
) {
	c.logger.Error(
		"settings request failed",
		"request_id", httpapi.RequestID(r),
		"error", err,
	)
	httpapi.Fail(w, r, http.StatusInternalServerError, httpapi.ErrorBody{
		Code:      "INTERNAL_ERROR",
		Kind:      "unknown",
		Message:   message,
		Retryable: true,
	})
}

func writeValidationError(w http.ResponseWriter, r *http.Request, message string) {
	httpapi.Fail(w, r, http.StatusBadRequest, httpapi.ErrorBody{
		Code:      "VALIDATION_ERROR",
		Kind:      "validation",
		Message:   message,
		Retryable: false,
	})
}
