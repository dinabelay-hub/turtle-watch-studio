import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.linear_model import LinearRegression
from xgboost import XGBClassifier


class AgeAdjust(BaseEstimator, TransformerMixin):
    # The LAST TWO input columns must be age and age squared.
    # Output: each feature minus the value expected at the child's age (age columns dropped).
    def fit(self, X, y=None):
        X = np.asarray(X, float)
        A, F = X[:, -2:], X[:, :-2]
        self.models_ = [LinearRegression().fit(A, F[:, j]) for j in range(F.shape[1])]
        return self

    def transform(self, X):
        X = np.asarray(X, float)
        A, F = X[:, -2:], X[:, :-2]
        return np.column_stack([F[:, j] - m.predict(A) for j, m in enumerate(self.models_)])


class BalancedXGB(XGBClassifier):
    # ADHD weighted by controls / ADHD in the training children (like class_weight='balanced').
    def fit(self, X, y, **kwargs):
        y = np.asarray(y)
        self.set_params(scale_pos_weight=(y == 0).sum() / max((y == 1).sum(), 1))
        return super().fit(X, y, **kwargs)
