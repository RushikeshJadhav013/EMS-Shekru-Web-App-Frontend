import { useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE_URL } from '@/lib/api';

interface ValidationResult {
  available: boolean;
  message: string;
}

interface UseFieldValidationOptions {
  endpoint: string;
  debounceMs?: number;
  excludeUserId?: number;
  enabled?: boolean;
}

export const useFieldValidation = (options: UseFieldValidationOptions) => {
  const { endpoint, debounceMs = 500, excludeUserId, enabled = true } = options;
  const [isValidating, setIsValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null);
  const [error, setError] = useState<string>('');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const validateField = useCallback(
    (value: string) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      if (!enabled || !value || !value.trim()) {
        setValidationResult(null);
        setError('');
        setIsValidating(false);
        return;
      }

      timerRef.current = window.setTimeout(async () => {
        setIsValidating(true);
        setError('');

        try {
          const encodedValue = encodeURIComponent(value.trim());
          const url = excludeUserId
            ? `${API_BASE_URL}/${endpoint}/${encodedValue}?exclude_user_id=${excludeUserId}`
            : `${API_BASE_URL}/${endpoint}/${encodedValue}`;

          const token = localStorage.getItem('token');
          const response = await fetch(url, {
            headers: {
              'Authorization': token ? (token.startsWith('Bearer ') ? token : `Bearer ${token}`) : '',
              'Content-Type': 'application/json',
            },
          });

          if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
          }

          const result: ValidationResult = await response.json();
          setValidationResult(result);
        } catch (err) {
          console.error('Validation error:', err);
          setError('Unable to validate field. Please try again.');
          setValidationResult(null);
        } finally {
          setIsValidating(false);
        }
      }, debounceMs);
    },
    [endpoint, debounceMs, excludeUserId, enabled]
  );

  const clearValidation = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setValidationResult(null);
    setError('');
    setIsValidating(false);
  }, []);

  return {
    validateField,
    clearValidation,
    isValidating,
    validationResult,
    error,
    isAvailable: validationResult?.available ?? true,
    validationMessage: validationResult?.message || error
  };
};